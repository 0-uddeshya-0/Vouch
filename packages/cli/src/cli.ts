#!/usr/bin/env node
/**
 * vouch - run Vouch's analysis outside GitHub: any CI, any git host, your laptop.
 *
 *   vouch review [--base <ref>] [--format text|json|sarif] [--fail-on blocking|never]
 *   vouch scan   [dir] [--sbom <file>] [--fail-on low|medium|high|critical|never]
 *   vouch sbom   [dir] [-o <file>]
 *
 * Exit codes: 0 clean, 1 findings at/above the fail threshold, 2 usage or runtime error.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, basename } from 'node:path';
import { parseArgs } from 'node:util';
import {
  RegistryClient,
  analyzePullRequest,
  checkVulnerabilities,
  evaluateMaintainerGate,
  isBlockingCandidate,
  repoConfigFileSchema,
  resolveRepoConfig,
  type RepoConfig,
} from '@vouch/core/engine';
import { defaultBase, diffAgainst, repoPaths } from './git';
import { renderText, severityAtLeast } from './report';
import { toSarif } from './sarif';
import {
  componentsFromPackageLock,
  componentsFromRequirements,
  toCycloneDx,
  type Component,
} from './sbom';

const VERSION = '0.1.0';

const HELP = `vouch ${VERSION}

Usage:
  vouch review [--base <ref>] [--format text|json|sarif] [--fail-on blocking|never] [--no-osv]
      Analyse the diff between <ref> and HEAD (default: the repo's default branch).
  vouch scan [dir] [--sbom <file>] [--fail-on low|medium|high|critical|never]
      Read package-lock.json / pinned requirements.txt, check every component against OSV.
  vouch sbom [dir] [-o <file>]
      Write a CycloneDX 1.5 SBOM (importable into Dependency-Track).

Config: vouch.json in the working directory (same file the GitHub App reads).
Exit codes: 0 clean, 1 findings at or above the threshold, 2 error.`;

function loadConfig(cwd: string): RepoConfig {
  for (const name of ['vouch.json', '.vouchrc.json']) {
    const file = join(cwd, name);
    if (existsSync(file)) {
      const parsed = repoConfigFileSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
      if (!parsed.success) {
        throw new Error(`${name} is invalid: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
      }
      return resolveRepoConfig(parsed.data);
    }
  }
  return resolveRepoConfig(undefined);
}

/** fetch wrapper that remembers whether any OSV batch failed, so partial results are reported as such. */
function trackedFetch(): { fetchImpl: typeof fetch; failures: () => number } {
  let failed = 0;
  const fetchImpl = (async (...args: Parameters<typeof fetch>) => {
    const res = await fetch(...args);
    if (!res.ok) {
      failed++;
    }
    return res;
  }) as typeof fetch;
  return { fetchImpl, failures: () => failed };
}

function collectComponents(dir: string): Component[] {
  const out: Component[] = [];
  const lock = join(dir, 'package-lock.json');
  if (existsSync(lock)) {
    out.push(...componentsFromPackageLock(readFileSync(lock, 'utf8')));
  }
  const req = join(dir, 'requirements.txt');
  if (existsSync(req)) {
    out.push(...componentsFromRequirements(readFileSync(req, 'utf8')));
  }
  return out;
}

async function review(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      base: { type: 'string' },
      format: { type: 'string', default: 'text' },
      'fail-on': { type: 'string', default: 'blocking' },
      'no-osv': { type: 'boolean', default: false },
    },
  });
  const cwd = process.cwd();
  const config = loadConfig(cwd);
  const files = diffAgainst(values.base ?? defaultBase(cwd), cwd);
  const osv = trackedFetch();
  const result = await analyzePullRequest({
    files,
    repoPaths: repoPaths(cwd),
    config,
    registry: new RegistryClient(),
    osv: !values['no-osv'],
    fetchImpl: osv.fetchImpl,
  });
  const gate = config.gate === 'off'
    ? undefined
    : evaluateMaintainerGate({
        files: files.filter((f) => f.status !== 'removed').map((f) => ({ filename: f.filename, patch: f.patch })),
        prTitle: '',
        prBody: '',
        authorAssociation: 'NONE',
        findings: result.findings,
        config,
      });

  if (values.format === 'json') {
    console.log(JSON.stringify({ findings: result.findings, gate }, null, 2));
  } else if (values.format === 'sarif') {
    console.log(JSON.stringify(toSarif(result.findings, VERSION), null, 2));
  } else {
    console.log(renderText(result.findings, gate));
  }
  if (result.osvError || osv.failures() > 0) {
    console.error('warning: OSV vulnerability lookup was incomplete; known-CVE coverage is partial for this run.');
  }
  const blocking = result.findings.some((f) => isBlockingCandidate(f));
  return values['fail-on'] !== 'never' && blocking ? 1 : 0;
}

async function scan(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      sbom: { type: 'string' },
      format: { type: 'string', default: 'text' },
      'fail-on': { type: 'string', default: 'high' },
    },
  });
  const dir = resolve(positionals[0] ?? '.');
  const components = collectComponents(dir);
  if (components.length === 0) {
    console.error('No package-lock.json or pinned requirements.txt found in ' + dir);
    return 2;
  }
  if (values.sbom) {
    writeFileSync(values.sbom, JSON.stringify(toCycloneDx(components, basename(dir), VERSION), null, 2));
  }
  const osv = trackedFetch();
  const findings = (await checkVulnerabilities(components, osv.fetchImpl)).map((f) => {
    // The shared scanner anchors to package.json; in scan mode point at the file the component came from.
    const hit = components.find((c) => f.title.endsWith(`in ${c.name}@${c.version}`));
    return hit ? { ...f, filePath: hit.source, lineStart: 1, lineEnd: 1 } : f;
  });
  if (values.format === 'json') {
    console.log(JSON.stringify({ components: components.length, findings }, null, 2));
  } else if (values.format === 'sarif') {
    console.log(JSON.stringify(toSarif(findings, VERSION), null, 2));
  } else {
    console.log(`${components.length} components checked.`);
    console.log(renderText(findings));
  }
  if (osv.failures() > 0) {
    console.error(`error: ${osv.failures()} OSV batch request(s) failed; results are incomplete.`);
    return 2;
  }
  const threshold = values['fail-on'] as string;
  return threshold !== 'never' && findings.some((f) => severityAtLeast(f.severity, threshold)) ? 1 : 0;
}

function sbom(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { output: { type: 'string', short: 'o' } },
  });
  const dir = resolve(positionals[0] ?? '.');
  const components = collectComponents(dir);
  if (components.length === 0) {
    console.error('No package-lock.json or pinned requirements.txt found in ' + dir);
    return 2;
  }
  const doc = JSON.stringify(toCycloneDx(components, basename(dir), VERSION), null, 2);
  if (values.output) {
    writeFileSync(values.output, doc);
    console.error(`Wrote ${components.length} components to ${values.output}`);
  } else {
    console.log(doc);
  }
  return 0;
}

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);
  switch (command) {
    case 'review':
      return review(rest);
    case 'scan':
      return scan(rest);
    case 'sbom':
      return sbom(rest);
    case '--version':
    case '-v':
      console.log(VERSION);
      return 0;
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      console.log(HELP);
      return 0;
    default:
      console.error(`Unknown command "${command}".\n\n${HELP}`);
      return 2;
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
);
