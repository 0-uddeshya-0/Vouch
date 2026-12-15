/**
 * Single source of truth for "does this finding gate a merge?".
 *
 * The Maintainer Gate and the check-run conclusion both ask this question; if
 * they answered differently the comment and the check would disagree. Only
 * PROOF blocks:
 *  - a hallucinated package at or above PROOF_CONFIDENCE (named in a manifest
 *    and absent from the registry: it cannot be installed), or
 *  - a high/critical security finding.
 * Heuristic hits (an import that may be first-party, a low-confidence secret)
 * are shown as warnings and never fail a PR on their own.
 */

export const PROOF_CONFIDENCE = 0.9;

export interface BlockingCandidate {
  type: string;
  severity: string;
  confidence?: number | null;
}

export function isBlockingCandidate(f: BlockingCandidate): boolean {
  if (f.type === 'hallucination') {
    return (f.confidence ?? 0) >= PROOF_CONFIDENCE;
  }
  if (f.type === 'security') {
    const severity = f.severity.toLowerCase();
    return severity === 'high' || severity === 'critical';
  }
  return false;
}
