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
  DECISIONS_PATH,
  RegistryClient,
  parseDecisions,
  analyzePullRequest,
  checkVulnerabilities,
  evaluateMaintainerGate,
  isBlockingCandidate,
  repoConfigFileSchema,
  resolveRepoConfig,
  type RepoConfig,
} from '@vouch/core/engine';
import { defaultBase, diffAgainst, repoPaths, showAt } from './git';
import { renderText, severityAtLeast } from './report';
import { toSarif } from './sarif';
import { collectComponents, SUPPORTED_FILES, type Collected } from './lockfiles';
import { toCycloneDx } from './sbom';

const VERSION = '0.1.0';

const HELP = `vouch ${VERSION}

Usage:
  vouch review [--base <ref>] [--format text|json|sarif] [--fail-on blocking|never] [--no-osv] [--local-config]
      Analyse the diff between <ref> and HEAD (default: the repo's default branch).
  vouch scan [dir] [--sbom <file>] [--fail-on low|medium|high|critical|never]
      Read every lockfile under dir (npm, pnpm, yarn, pip pins, poetry, uv, pom.xml) and check OSV.
  vouch sbom [dir] [-o <file>]
      Write a CycloneDX 1.5 SBOM (importable into Dependency-Track).

Config: vouch.json and .vouch/decisions.json are read from the BASE ref (--local-config: working tree).
Exit codes: 0 clean, 1 findings at or above the threshold, 2 error.`;

type ReadFile = (path: string) => string | null;

function loadConfig(read: ReadFile): RepoConfig {
  for (const name of ['vouch.json', '.vouchrc.json']) {
    const raw = read(name);
    if (raw !== null) {
      const parsed = repoConfigFileSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) {
        throw new Error(`${name} is invalid: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
      }
      return resolveRepoConfig(parsed.data);
    }
  }
  return resolveRepoConfig(undefined);
}

/** A mistyped option must not silently disable the threshold. */
function oneOf(flag: string, value: string | undefined, allowed: string[]): void {
  if (!allowed.includes(value ?? '')) {
    throw new Error(`${flag} must be one of ${allowed.join(', ')} (got "${value}")`);
  }
}

/** Components under `dir`, or null (with the reason printed) when the result would be misleading. */
function load(dir: string): Collected | null {
  const found = collectComponents(dir);
  for (const error of found.errors) {
    console.error(`error: could not parse ${error}`);
  }
  if (found.errors.length) {
    return null;
  }
  if (found.components.length === 0) {
    console.error(`No components found under ${dir}. Supported files: ${SUPPORTED_FILES.join(', ')}`);
    return null;
  }
  return found;
}

async function review(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      base: { type: 'string' },
      format: { type: 'string', default: 'text' },
      'fail-on': { type: 'string', default: 'blocking' },
      'no-osv': { type: 'boolean', default: false },
      'local-config': { type: 'boolean', default: false },
    },
  });
  const cwd = process.cwd();
  const base = values.base ?? defaultBase(cwd);
  const files = diffAgainst(base, cwd);
  // Policy comes from the base branch, so a pull request cannot relax its own review.
  const read: ReadFile = values['local-config']
    ? (path) => (existsSync(join(cwd, path)) ? readFileSync(join(cwd, path), 'utf8') : null)
    : (path) => showAt(base, path, cwd);
  const config = loadConfig(read);
  const decisions = parseDecisions(read(DECISIONS_PATH));
  if (decisions.error) {
    console.error(`warning: ignoring invalid ${DECISIONS_PATH}: ${decisions.error}`);
  }
  oneOf('--format', values.format, ['text', 'json', 'sarif']);
  oneOf('--fail-on', values['fail-on'], ['blocking', 'never']);
  const result = await analyzePullRequest({
    files,
    repoPaths: repoPaths(cwd),
    config,
    decisions: decisions.decisions,
    registry: new RegistryClient(),
    osv: !values['no-osv'],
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
        unchecked: result.unchecked,
      });

  if (values.format === 'json') {
    console.log(JSON.stringify({ findings: result.findings, suppressed: result.suppressed, unchecked: result.unchecked, gate }, null, 2));
  } else if (values.format === 'sarif') {
    console.log(JSON.stringify(toSarif(result.findings, VERSION), null, 2));
  } else {
    console.log(renderText(result.findings, gate));
    for (const { finding, decision } of result.suppressed) {
      console.log(`suppressed: ${finding.ruleId} ${finding.filePath}:${finding.lineStart} - ${decision.reason}`);
    }
  }
  for (const item of result.unchecked) {
    console.error(`warning: not checked - ${item}`);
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
  oneOf('--format', values.format, ['text', 'json', 'sarif']);
  oneOf('--fail-on', values['fail-on'], ['low', 'medium', 'high', 'critical', 'never']);
  const dir = resolve(positionals[0] ?? '.');
  const found = load(dir);
  if (!found) {
    return 2;
  }
  const { components } = found;
  if (values.sbom) {
    writeFileSync(values.sbom, JSON.stringify(toCycloneDx(components, basename(dir), VERSION), null, 2));
  }
  let incomplete = 0;
  const findings = (await checkVulnerabilities(components, fetch, () => incomplete++)).map((f) => {
    // The shared scanner anchors to package.json; in scan mode point at the file the component came from.
    const hit = components.find((c) => f.title.endsWith(`in ${c.name}@${c.version}`));
    return hit ? { ...f, filePath: hit.source, lineStart: 1, lineEnd: 1 } : f;
  });
  if (values.format === 'json') {
    console.log(JSON.stringify({ components: components.length, findings }, null, 2));
  } else if (values.format === 'sarif') {
    console.log(JSON.stringify(toSarif(findings, VERSION), null, 2));
  } else {
    console.log(`${components.length} components from ${found.files.join(', ')} checked.`);
    console.log(renderText(findings));
  }
  if (incomplete > 0) {
    console.error(`error: ${incomplete} OSV request(s) failed; results are incomplete.`);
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
  const found = load(dir);
  if (!found) {
    return 2;
  }
  const { components } = found;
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
