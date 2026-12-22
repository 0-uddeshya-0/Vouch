/**
 * Turns whole file versions into the small patches the line-based rules read.
 *
 * A package.json parsed at both versions says exactly which dependencies a
 * change adds; diff lines alone miss two entries on one line or an `npm:` alias
 * and mistake a `"mongodbVersion": "7.0.14"` setting for a package.
 */

const SECTIONS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'] as const;

type Manifest = Partial<Record<(typeof SECTIONS)[number], Record<string, unknown>>>;

const VERSION_LIKE = /^(?:[~^]|>=?|<=?|=)?\s*\d|^\*$|^x$|^latest$|^next$|^(?:workspace|file|link|portal|github|git):|^git\+|^https?:/;

function normalise(name: string, range: string): [string, string] {
  const alias = /^npm:((?:@[^/@]+\/)?[^@]+)(?:@(.*))?$/.exec(range.trim());
  if (alias) {
    return normalise(alias[1], alias[2] ?? '*');
  }
  const value = range.trim().replace(/^v(?=\d)/, '');
  if (VERSION_LIKE.test(value)) {
    return [name, value];
  }
  // `owner/repo` is GitHub shorthand; anything else ("", "beta") is a registry tag.
  return [name, /^[\w.-]+\/[\w.-]+(#.*)?$/.test(value) ? `github:${value}` : '*'];
}

function lineOf(text: string, section: string, key: string): number {
  const lines = text.split('\n');
  const start = Math.max(0, lines.findIndex((l) => l.includes(`"${section}"`)));
  const hit = lines.findIndex((l, i) => i >= start && l.includes(`"${key}"`));
  return hit === -1 ? 1 : hit + 1;
}

/** A patch holding one line per added or changed dependency, or null when either version is not JSON. */
export function packageJsonDependencyPatch(head: string, base: string | null | undefined): string | null {
  let after: Manifest;
  let before: Manifest;
  try {
    after = JSON.parse(head) as Manifest;
    before = base ? (JSON.parse(base) as Manifest) : {};
  } catch {
    return null;
  }
  const hunks: string[] = [];
  for (const section of SECTIONS) {
    for (const [key, range] of Object.entries(after?.[section] ?? {})) {
      const old = before?.[section]?.[key];
      if (typeof range !== 'string' || old === range) {
        continue;
      }
      const [name, value] = normalise(key, range);
      const line = lineOf(head, section, key);
      const rows = [` "${section}": {`];
      if (typeof old === 'string') {
        rows.push(`-    "${name}": ${JSON.stringify(old)},`);
      }
      rows.push(`+    "${name}": ${JSON.stringify(value)},`);
      // The context row occupies the line before the dependency, keeping its number right.
      hunks.push(`@@ -1 +${line - 1},2 @@`, ...rows);
    }
  }
  return hunks.join('\n');
}

/** Added lines of a file whose diff the host withheld: lines of `head` that `base` does not have. */
export function addedLinesPatch(head: string, base: string | null | undefined): string {
  const remaining = new Map<string, number>();
  for (const line of base?.split(/\r?\n/) ?? []) {
    remaining.set(line, (remaining.get(line) ?? 0) + 1);
  }
  const hunks: string[] = [];
  let previous = -2;
  head.split(/\r?\n/).forEach((line, index) => {
    const have = remaining.get(line) ?? 0;
    if (have > 0) {
      remaining.set(line, have - 1);
      return;
    }
    if (index !== previous + 1) {
      hunks.push(`@@ -1 +${index + 1} @@`);
    }
    hunks.push(`+${line}`);
    previous = index;
  });
  return hunks.join('\n');
}
