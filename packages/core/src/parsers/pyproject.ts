/**
 * Dependency extraction from a pyproject.toml PATCH.
 *
 * A diff shows only fragments, so a line like `module = ["foo.*"]` cannot be
 * told apart from a dependency without knowing which TOML table it sits in.
 * Reading every added `key =` as a package name (the old behaviour) turned
 * `[tool.mypy]` keys and PEP 735 group names into "hallucinated" packages.
 *
 * This walker tracks the table header and the enclosing array key across
 * context and added lines, and only reports names it can attribute to a
 * dependency declaration. When the surrounding table is not visible in the
 * hunk it falls back to strongly dependency-shaped strings only (a PEP 508
 * string with a version specifier, extras or marker) and otherwise stays
 * silent: a missed finding is cheaper than a false hallucination.
 */

export interface PyprojectDependency {
  name: string;
  /** 1-based line in the new file */
  line: number;
}

/** Project name declared by a requirements.txt line, or null for options, URLs, paths and comments. */
export function requirementLineName(line: string): string | null {
  const text = line.replace(/(^|\s)#.*$/, '').replace(/\s--?[a-z].*$/, '').replace(/\\$/, '').trim();
  if (!text || text.startsWith('-') || /:\/\/|^[./]/.test(text)) {
    return null;
  }
  return requirementName(text, false);
}

/** Keys whose array value lists PEP 508 requirement strings. */
const DEP_ARRAY_KEYS = new Set(['dependencies', 'dev-dependencies', 'requires']);

/** Tables whose every array value lists requirement strings (group name = key). */
const DEP_TABLES = [/^dependency-groups$/, /^project\.optional-dependencies$/, /^tool\.pdm\.dev-dependencies$/];

/** Poetry style: `name = "^1.0"` entries, the key IS the package. */
const POETRY_TABLE = /^tool\.poetry(\.group\.[^.]+)?\.(dev-)?dependencies$/;

/** Tables where a bare string line may still be a requirement (arrays we cannot see the opener of). */
function mayHoldRequirements(table: string | null): boolean {
  return (
    table === null ||
    table === 'project' ||
    table === 'build-system' ||
    DEP_TABLES.some((re) => re.test(table))
  );
}

function isDepArray(key: string, table: string | null): boolean {
  return DEP_ARRAY_KEYS.has(key) || (table !== null && DEP_TABLES.some((re) => re.test(table)));
}

const STRING_LITERAL = /"((?:[^"\\]|\\.)*)"|'([^']*)'/g;

function stripStrings(text: string): string {
  return text.replace(STRING_LITERAL, '""');
}

/**
 * Parse the project name out of a PEP 508 requirement string.
 * Returns null for anything that is not a plain index requirement.
 * `requireStrong` demands a version specifier, extras or environment marker.
 */
function requirementName(raw: string, requireStrong: boolean): string | null {
  const m = raw.trim().match(/^([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\s*(\[[^\]]*\])?\s*(.*)$/);
  if (!m) {
    return null;
  }
  const [, name, extras, rest] = m;
  if (rest !== '' && !/^[<>=!~;(]/.test(rest)) {
    // `@ url` direct references are not index packages; prose and classifiers land here too
    return null;
  }
  if (requireStrong && !extras && rest === '') {
    return null;
  }
  return name.toLowerCase() === 'python' ? null : name;
}

function stringsIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(STRING_LITERAL)) {
    out.push(m[1] ?? m[2] ?? '');
  }
  return out;
}

export function parseAddedPyprojectDeps(patch: string): PyprojectDependency[] {
  const found = new Map<string, PyprojectDependency>();
  const add = (name: string | null, line: number): void => {
    if (name && !found.has(name.toLowerCase())) {
      found.set(name.toLowerCase(), { name, line });
    }
  };

  let seenHunk = false;
  let table: string | null = null;
  let arrayKey: string | null = null;
  let newLine = 0;

  for (const row of patch.split(/\r?\n/)) {
    if (row.startsWith('@@')) {
      seenHunk = true;
      const m = row.match(/\+(\d+)/);
      newLine = m ? Number(m[1]) : 0;
      table = null;
      arrayKey = null;
      continue;
    }
    if (!seenHunk || row.startsWith('\\')) {
      continue;
    }
    const tag = row[0];
    if (tag !== '+' && tag !== ' ') {
      continue; // removed lines (and anything else) do not exist in the new file
    }
    const added = tag === '+';
    const lineNo = newLine++;
    const text = row.slice(1).trim();
    if (!text || text.startsWith('#')) {
      continue;
    }

    if (arrayKey !== null) {
      if (text.startsWith(']')) {
        arrayKey = null;
        continue;
      }
      if (added) {
        const dep = isDepArray(arrayKey, table);
        for (const s of stringsIn(text)) {
          add(requirementName(s, !dep), lineNo);
        }
      }
      if (stripStrings(text).includes(']')) {
        arrayKey = null;
      }
      continue;
    }

    const header = text.match(/^\[\[?\s*([^\]]+?)\s*\]\]?\s*(?:#.*)?$/);
    if (header) {
      table = header[1].replace(/\s+/g, '');
      continue;
    }

    const open = text.match(/^([A-Za-z0-9_.-]+|"[^"]+")\s*=\s*\[(.*)$/);
    if (open) {
      const key = open[1].replace(/"/g, '');
      const rest = open[2];
      if (added) {
        const dep = isDepArray(key, table);
        for (const s of stringsIn(rest)) {
          add(requirementName(s, !dep), lineNo);
        }
      }
      arrayKey = stripStrings(rest).includes(']') ? null : key;
      continue;
    }

    if (!added) {
      continue;
    }

    const kv = text.match(/^([A-Za-z0-9_.-]+)\s*=\s*\S/);
    if (kv && table !== null && POETRY_TABLE.test(table)) {
      add(kv[1].toLowerCase() === 'python' ? null : kv[1], lineNo);
      continue;
    }

    // Bare string line inside an array whose opener is outside the hunk.
    if (mayHoldRequirements(table) && /^["'].*["']\s*,?\s*(#.*)?$/.test(text)) {
      for (const s of stringsIn(text)) {
        add(requirementName(s, true), lineNo);
      }
    }
  }

  return [...found.values()];
}
