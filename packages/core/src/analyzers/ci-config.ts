/**
 * CI / build-config rules. These look only at ADDED lines of workflow files,
 * Dockerfiles and shell scripts, and are advisory: type "ci-config" is never a
 * blocking candidate (see gate/blocking.ts), so they inform a reviewer without
 * ever failing a PR on their own.
 */

import type { FindingInput } from '@vouch/types';
import { addedLinesWithNumbers } from '../parsers/diff-lines';

export const isWorkflowPath = (f: string): boolean => /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/.test(f);
const isScriptPath = (f: string): boolean =>
  /(^|\/)(Dockerfile[^/]*|Makefile|[^/]+\.(sh|bash))$/.test(f) || isWorkflowPath(f);

/** Event/context fields an attacker controls (PR title, branch name, comment text...). */
const UNTRUSTED_CONTEXT =
  /\$\{\{\s*(?:github\.event\.(?:issue|pull_request|comment|review|review_comment|discussion|pages|commits|head_commit)[\w.[\]*]*\.(?:title|body|head\.ref|head\.label|label|message|name|email|default_branch|ref)|github\.head_ref|github\.event\.workflow_run\.[\w.]*(?:head_branch|head_commit\.message|display_title))\s*\}\}/;

/** `key: ${{ expr }}` alone on a line is an env/with assignment, not shell interpolation. */
const PURE_ASSIGNMENT = /^\s*(?:-\s*)?[A-Za-z_][\w-]*:\s*["']?\$\{\{[^}]*\}\}["']?\s*$/;

const FIRST_PARTY_ACTION_OWNERS = new Set(['actions', 'github']);
const SHA = /^[0-9a-f]{40}$/;
const CURL_PIPE_SHELL = /\b(?:curl|wget)\b[^|\n]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/;

function finding(
  ruleId: string,
  severity: 'low' | 'medium' | 'high',
  confidence: number,
  filePath: string,
  line: number,
  title: string,
  description: string,
  snippet: string
): FindingInput {
  return {
    ruleId,
    type: 'ci-config',
    severity,
    confidence,
    filePath,
    lineStart: line,
    lineEnd: line,
    title,
    description,
    codeSnippet: snippet.trim().slice(0, 200),
  };
}

export function analyzeCiConfig(patch: string, filePath: string): FindingInput[] {
  if (!isScriptPath(filePath)) {
    return [];
  }
  const workflow = isWorkflowPath(filePath);
  const rows = addedLinesWithNumbers(patch);
  const out: FindingInput[] = [];
  const seenActions = new Set<string>();

  for (const { text, line } of rows) {
    const code = text.replace(/\s+#.*$/, '');
    if (!code.trim() || code.trim().startsWith('#')) {
      continue;
    }

    if (workflow && UNTRUSTED_CONTEXT.test(code) && !PURE_ASSIGNMENT.test(code)) {
      out.push(
        finding(
          'ci.expression-injection',
          'high',
          0.7,
          filePath,
          line,
          'Untrusted input interpolated into a workflow script',
          'An attacker-controlled field (PR title, branch name, comment body...) is expanded by GitHub into the script text before the shell runs, so a crafted value runs arbitrary commands. Pass it through an env: variable and reference the variable instead.',
          text
        )
      );
    }

    if (workflow) {
      const uses = code.match(/^\s*(?:-\s*)?uses:\s*["']?([\w.-]+)\/([\w./-]+)@([^\s"']+)/);
      if (uses) {
        const [, owner, repoPath, ref] = uses;
        const key = `${owner}/${repoPath}@${ref}`;
        if (!FIRST_PARTY_ACTION_OWNERS.has(owner) && !SHA.test(ref) && !seenActions.has(key)) {
          seenActions.add(key);
          out.push(
            finding(
              'ci.unpinned-action',
              'low',
              0.6,
              filePath,
              line,
              `Third-party action ${owner}/${repoPath} is not pinned to a commit`,
              `A tag or branch (@${ref}) can be moved by the action's owner, or by whoever compromises it. Pin to the full 40-character commit SHA and keep the version in a trailing comment.`,
              text
            )
          );
        }
      }

      if (/^\s*permissions:\s*write-all\b/.test(code)) {
        out.push(
          finding(
            'ci.permissions',
            'medium',
            0.8,
            filePath,
            line,
            'Workflow grants write-all token permissions',
            'Every job gets a read/write GITHUB_TOKEN. Declare the minimum per job (for example contents: read) so a compromised step cannot push code or tamper with releases.',
            text
          )
        );
      }

      if (/\bpull_request_target\b/.test(code)) {
        const checksOutHead = rows.some(
          (r) => /ref:\s*\$\{\{\s*github\.(?:event\.pull_request\.head|head_ref)/.test(r.text)
        );
        if (checksOutHead) {
          out.push(
            finding(
              'ci.permissions',
              'high',
              0.7,
              filePath,
              line,
              'pull_request_target workflow checks out the PR head',
              'pull_request_target runs with repository secrets and a write token. Checking out and running code from the pull request in that context lets any contributor exfiltrate them.',
              text
            )
          );
        }
      }
    }

    if (CURL_PIPE_SHELL.test(code)) {
      out.push(
        finding(
          'ci.curl-pipe-shell',
          'medium',
          0.7,
          filePath,
          line,
          'Remote script piped straight into a shell',
          'Running a downloaded script without pinning or verifying it means whatever the server returns on build day is executed. Download a versioned file, verify its checksum, then run it.',
          text
        )
      );
    }
  }

  return out;
}
