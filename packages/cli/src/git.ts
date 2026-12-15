import { execFileSync } from 'node:child_process';
import type { EngineFile } from '@vouch/core/engine';

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

/** Split a multi-file unified diff into one EngineFile per file. */
export function parseUnifiedDiff(diff: string): EngineFile[] {
  const files: EngineFile[] = [];
  const blocks = diff.split(/^diff --git /m).slice(1);
  for (const block of blocks) {
    const header = block.split('\n', 1)[0];
    const nameMatch = /^a\/(.+?) b\/(.+)$/.exec(header);
    if (!nameMatch) {
      continue;
    }
    const filename = nameMatch[2];
    const status = /^new file mode/m.test(block)
      ? 'added'
      : /^deleted file mode/m.test(block)
        ? 'removed'
        : /^rename from/m.test(block)
          ? 'renamed'
          : 'modified';
    const hunkStart = block.search(/^@@ /m);
    files.push({ filename, status, patch: hunkStart === -1 ? '' : block.slice(hunkStart).replace(/\n$/, '') });
  }
  return files;
}

export function diffAgainst(base: string, cwd: string): EngineFile[] {
  return parseUnifiedDiff(git(['diff', '--no-color', '--unified=3', '--no-ext-diff', `${base}...HEAD`], cwd));
}

export function repoPaths(cwd: string): string[] {
  return git(['ls-files'], cwd).split('\n').filter(Boolean);
}

/** Best-effort default base: the upstream default branch, else main/master. */
export function defaultBase(cwd: string): string {
  for (const ref of ['origin/HEAD', 'origin/main', 'origin/master', 'main', 'master']) {
    try {
      git(['rev-parse', '--verify', '--quiet', ref], cwd);
      return ref;
    } catch {
      /* try the next one */
    }
  }
  throw new Error('Could not find a base branch. Pass one with --base <ref>.');
}
