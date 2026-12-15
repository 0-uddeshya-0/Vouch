/**
 * First-party Python modules of a repository, derived from its file paths.
 *
 * `from recognition.models import X` inside the `recognition/` package must
 * never be looked up on PyPI: it is the repo's own code. Paths come from the
 * repository tree at the PR head (plus the PR's changed files as a fallback).
 */

/** Conventional source roots whose children are the importable packages. */
const LAYOUT_ROOTS = new Set(['src', 'lib', 'python']);

export function collectFirstPartyPythonModules(paths: readonly string[]): Set<string> {
  const modules = new Set<string>();

  for (const path of paths) {
    if (!/\.pyi?$/.test(path)) {
      continue;
    }
    const segments = path.split('/');
    const stem = segments[segments.length - 1].replace(/\.pyi?$/, '');
    const dirs = segments.slice(0, -1);

    if (dirs.length === 0) {
      modules.add(stem);
    } else {
      modules.add(dirs[0]);
      if (LAYOUT_ROOTS.has(dirs[0])) {
        modules.add(dirs.length > 1 ? dirs[1] : stem);
      }
      if (stem === '__init__') {
        // nested package roots (monorepos): the directory holding __init__.py is importable
        modules.add(dirs[dirs.length - 1]);
      }
    }
  }

  modules.delete('__init__');
  return modules;
}
