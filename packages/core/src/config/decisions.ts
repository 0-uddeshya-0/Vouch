/**
 * Reviewed suppressions: `.vouch/decisions.json`.
 *
 * Every decision names a rule, narrows it to a path and/or a text match, says
 * why, and can expire. Callers must read the file from the TARGET branch, never
 * from the pull request under review, so an author cannot silence their own finding.
 */
import { z } from 'zod';
import type { FindingInput } from '@vouch/types';

export const DECISIONS_PATH = '.vouch/decisions.json';

const decisionSchema = z
  .object({
    ruleId: z.string().min(1),
    /** Exact file path, or a directory prefix ending in "/" */
    path: z.string().min(1).optional(),
    /** Substring of the finding's title or code snippet */
    match: z.string().min(3).optional(),
    reason: z.string().min(3),
    /** Last day (UTC, YYYY-MM-DD) the decision applies */
    expires: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  })
  .refine((d) => !d.ruleId.startsWith('secret.') || d.path !== undefined, {
    // The matched text of a secret is the author's own line, so text alone could be copied to hide a new one.
    message: 'a secret decision needs "path"',
  })
  .refine((d) => d.path !== undefined || d.match !== undefined, {
    message: 'a decision needs "path" or "match"; use vouch.json "rules" to switch a whole rule off',
  });

export const decisionsFileSchema = z.object({ decisions: z.array(decisionSchema) });
export type Decision = z.infer<typeof decisionSchema>;

/** Parse the file's text. Invalid content yields no decisions plus the reason, never a silent mute. */
export function parseDecisions(raw: string | null | undefined): { decisions: Decision[]; error?: string } {
  if (!raw) {
    return { decisions: [] };
  }
  try {
    const parsed = decisionsFileSchema.safeParse(JSON.parse(raw));
    return parsed.success
      ? { decisions: parsed.data.decisions }
      : { decisions: [], error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
  } catch (error) {
    return { decisions: [], error: error instanceof Error ? error.message : String(error) };
  }
}

/** A vulnerability is accepted for a package or an exact version, never for a prefix of one. */
function matches(match: string, finding: FindingInput): boolean {
  if (finding.ruleId === 'vuln.osv') {
    const snippet = finding.codeSnippet ?? '';
    return snippet === match || snippet.startsWith(`${match}@`);
  }
  return `${finding.title}\n${finding.codeSnippet ?? ''}`.includes(match);
}

function applies(decision: Decision, finding: FindingInput, today: string): boolean {
  if (decision.ruleId !== finding.ruleId) {
    return false;
  }
  if (decision.expires && decision.expires < today) {
    return false;
  }
  if (decision.path) {
    const hit = decision.path.endsWith('/')
      ? finding.filePath.startsWith(decision.path)
      : finding.filePath === decision.path;
    if (!hit) {
      return false;
    }
  }
  if (decision.match && !matches(decision.match, finding)) {
    return false;
  }
  return true;
}

export function applyDecisions(
  findings: readonly FindingInput[],
  decisions: readonly Decision[],
  now: Date = new Date()
): { kept: FindingInput[]; suppressed: Array<{ finding: FindingInput; decision: Decision }> } {
  const today = now.toISOString().slice(0, 10);
  const kept: FindingInput[] = [];
  const suppressed: Array<{ finding: FindingInput; decision: Decision }> = [];
  for (const finding of findings) {
    const decision = decisions.find((d) => applies(d, finding, today));
    if (decision) {
      suppressed.push({ finding, decision });
    } else {
      kept.push(finding);
    }
  }
  return { kept, suppressed };
}
