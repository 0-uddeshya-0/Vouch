import type { FindingInput } from '@vouch/types';
import { addedLinesWithNumbers } from '../parsers/diff-lines';

/**
 * Entropy backstop for secrets the 12 format patterns miss (unknown token
 * formats). It is deliberately precise, not exhaustive: the format scanner
 * (`scanForSecrets`) is the recall layer. This is the low-false-positive
 * layer, so it only fires when ALL of the following hold:
 *
 *   1. the line is not a URL or a lockfile/minified artifact,
 *   2. the file is not prose/markup (md, html, svg, ifc, …),
 *   3. a secret-ish name is ASSIGNED a value (name = / name: / name =>),
 *   4. that value is a high-entropy token (mixed letters+digits, length >= 20),
 *   5. the token is not a placeholder or an ENV_VAR_STYLE identifier.
 *
 * Requiring secret context is what kills the noise — a long random-looking URL
 * or hash in a diff (the 94-false-positive portfolio case) carries no such
 * keyword, so it is never flagged.
 */

function shannonEntropy(s: string): number {
  const freq = new Map<string, number>();
  for (const ch of s) {
    freq.set(ch, (freq.get(ch) ?? 0) + 1);
  }
  let h = 0;
  for (const c of freq.values()) {
    const p = c / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

/** Secret-ish names. A value only counts when it is ASSIGNED to one of these. */
const SECRET_NAME =
  '(?:secret|token|api[_-]?key|apikey|passwd|password|pwd|auth|credential|private[_-]?key|access[_-]?key|client[_-]?secret|bearer|signing[_-]?key|encryption[_-]?key)';

/**
 * `<secret-ish name> [short filler] (: | = | =>) ["']? <opaque run>` - the value
 * must follow the name through an assignment. Merely mentioning "token" on a
 * line that also carries a long identifier (prose, env-var name lists, IDs)
 * is not enough.
 */
const SECRET_ASSIGNMENT = new RegExp(
  `${SECRET_NAME}[\\w"'\\-\\s]{0,24}?(?::|=>|=)\\s*["'\`]?([A-Za-z0-9+/_-]{20,})`,
  'i'
);

/** ENV_VAR_STYLE names (ALLOWED_DOMAINS, GITHUB_CLIENT_SECRET) are identifiers, not credentials. */
const ENV_VAR_NAME = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;

const PLACEHOLDER =
  /(example|placeholder|your[_-]|<your|xxxx+|redacted|changeme|dummy|sample|0{8,}|x{8,}|aaaa+)/i;

/** Files whose high-entropy strings are structurally non-secret (lockfiles, minified output, prose/markup, test fixtures). */
const SKIP_FILE =
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|composer\.lock|Cargo\.lock|poetry\.lock|Gemfile\.lock)$|\.(min\.(js|css)|map|snap|md|mdx|txt|rst|html?|svg|ifc)$|(^|\/)(__tests__|tests?|fixtures?)\/|\.(test|spec)\.[jt]sx?$|(^|\/)test_[^/]+\.py$|_test\.py$/i;

function looksLikeSecret(token: string): boolean {
  if (token.length < 20) {
    return false;
  }
  if (PLACEHOLDER.test(token) || ENV_VAR_NAME.test(token)) {
    return false;
  }
  // Real opaque credentials mix letters and digits; long identifiers and
  // hex-only/word-only runs are excluded to keep precision high.
  const hasLetter = /[A-Za-z]/.test(token);
  const hasDigit = /[0-9]/.test(token);
  if (!hasLetter || !hasDigit) {
    return false;
  }
  return shannonEntropy(token) >= 3.5;
}

export const entropyScanner = {
  scan(patch: string, filePath: string): FindingInput[] {
    if (SKIP_FILE.test(filePath)) {
      return [];
    }

    const out: FindingInput[] = [];
    for (const { text: content, line } of addedLinesWithNumbers(patch)) {
      // URLs are the dominant false-positive source (og:url meta tags, links).
      if (content.includes('://')) {
        continue;
      }
      const candidate = content.match(SECRET_ASSIGNMENT)?.[1];
      if (!candidate || !looksLikeSecret(candidate)) {
        continue;
      }

      out.push({
        ruleId: 'secret.entropy',
        type: 'security',
        severity: 'low',
        confidence: 0.5,
        filePath,
        lineStart: line,
        lineEnd: line,
        title: 'Possible hardcoded secret (high-entropy value)',
        description:
          'A high-entropy value sits next to a secret-like keyword. If this is a live credential, revoke and move it to an environment variable. Advisory — review to confirm.',
        codeSnippet: content.trim().slice(0, 120),
      });
    }
    return out;
  },
};
