import { execFileSync } from 'node:child_process';
import type { EngineFile } from '@vouch/core/engine';

function git(args: string[], cwd: string): string {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

const SOURCE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs|py|json|toml|ya?ml|txt|env|sh)$|(^|\/)\.env/i;

/** Split a multi-file unified diff into one EngineFile per file. */
export function parseUnifiedDiff(diff: string): EngineFile[] {
  const files: EngineFile[] = [];
  const blocks = diff.split(/^diff --git /m).slice(1);
  for (const block of blocks) {
    const header = block.split('\n', 1)[0];
    const nameMatch = /^(?:"a\/(?:[^"\\]|\\.)*"|a\/.+?) (?:"b\/((?:[^"\\]|\\.)*)"|b\/(.+))$/.exec(header);
    // Skipping a file we cannot name would pass it unreviewed.
    if (!nameMatch) {
      throw new Error(`Could not parse diff header: ${header}`);
    }
    const filename = nameMatch[2] ?? nameMatch[1].replace(/\\(.)/g, (_, c: string) => ({ t: '\t', n: '\n' })[c as 't' | 'n'] ?? c);
    const status = /^new file mode/m.test(block)
      ? 'added'
      : /^deleted file mode/m.test(block)
        ? 'removed'
        : /^rename from/m.test(block)
          ? 'renamed'
          : 'modified';
    const hunkStart = block.search(/^@@ /m);
    let patch = hunkStart === -1 ? '' : block.slice(hunkStart).replace(/\n$/, '');
    // `--text` also dumps real binaries. Source files are kept: a stray NUL must not hide one.
    if (patch.includes('\0') && !SOURCE_FILE.test(filename)) {
      patch = '';
    }
    files.push({ filename, status, patch });
  }
  return files;
}

export function diffAgainst(base: string, cwd: string): EngineFile[] {
  if (base.startsWith('-')) {
    throw new Error(`Invalid base ref "${base}"`);
  }
  // The flags override repository attributes and user settings that would hide or rename content.
  const files = parseUnifiedDiff(
    git(['diff', '--no-color', '--unified=3', '--no-ext-diff', '--no-textconv', '--text', '--src-prefix=a/', '--dst-prefix=b/', `${base}...HEAD`], cwd)
  );
  const mergeBase = git(['merge-base', base, 'HEAD'], cwd).trim();
  return files.map((file) => {
    if (file.status === 'removed' || !/(^|\/)package\.json$/.test(file.filename)) {
      return file;
    }
    const content = showAt('HEAD', file.filename, cwd);
    return content === null ? file : { ...file, content, baseContent: showAt(mergeBase, file.filename, cwd) };
  });
}

export function repoPaths(cwd: string): string[] {
  return git(['ls-files', '--full-name', ':/'], cwd).split('\n').filter(Boolean);
}

/** File content at `ref`, or null when it does not exist there. */
export function showAt(ref: string, path: string, cwd: string): string | null {
  try {
    return git(['show', `${ref}:${path}`], cwd);
  } catch {
    return null;
  }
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
