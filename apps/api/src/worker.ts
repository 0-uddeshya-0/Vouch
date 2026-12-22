/**
 * Analysis Worker
 * BullMQ worker for processing PR analysis jobs
 */

import { env } from '@vouch/config/env';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import {
  LLMRouter,
  RegistryClient,
  analyzePullRequest,
  formatPRComment,
  isPackageJsonPath,
  type EngineFile,
  CheckRunManager,
  getInstallationOctokit,
  auditLogger,
  fetchRepoConfig,
  fetchDecisions,
  formatResolvedComment,
  evaluateMaintainerGate,
  VOUCH_COMMENT_MARKER,
} from '@vouch/core';
import { getPrisma } from './plugins';
import type { FindingInput } from '@vouch/types';
import { RedisRegistryCacheAdapter } from './redis-registry-cache';
import { onShutdown } from './shutdown';

interface AnalysisJob {
  analysisId: string;
  installationId: number;
  repoId: number;
  repoFullName: string;
  prNumber: number;
  commitSha: string;
  defaultBranch: string;
  /** Optional: jobs enqueued before the gate feature lack these */
  prTitle?: string;
  prBody?: string | null;
  authorAssociation?: string;
  /** Set on the first attempt so retries finish the same check run instead of leaving it spinning */
  checkRunId?: number;
}

// BullMQ requires maxRetriesPerRequest: null on worker connections.
const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const registryCache = new RedisRegistryCacheAdapter(redis);
const registryClient = new RegistryClient({ cache: registryCache });

function createLlmRouter(): LLMRouter {
  return new LLMRouter({
    mode: env.VOUCH_MODE,
    anthropicApiKey: env.ANTHROPIC_API_KEY,
    ollamaBaseUrl: env.OLLAMA_BASE_URL,
    ollamaModel: env.OLLAMA_MODEL,
    haikuModel: env.ANTHROPIC_HAIKU_MODEL,
    sonnetModel: env.ANTHROPIC_SONNET_MODEL,
    escalationThreshold: 0.75,
  });
}

/** Human-readable analysis label for the check run / PR comment. */
function resolveModelLabel(mode: string, tier1: number, tier2: number): string {
  if (tier1 + tier2 === 0) {
    return 'deterministic analysis';
  }
  if (mode === 'zero-cost') {
    return `Ollama (${env.OLLAMA_MODEL})`;
  }
  return tier2 > 0 ? env.ANTHROPIC_SONNET_MODEL : env.ANTHROPIC_HAIKU_MODEL;
}

const worker = new Worker<AnalysisJob>('pr-analysis', async (job) => {
  const {
    analysisId,
    installationId,
    repoFullName,
    prNumber,
    commitSha,
    defaultBranch,
  } = job.data;

  console.log(`Processing analysis ${analysisId} for ${repoFullName}#${prNumber}`);

  const prisma = getPrisma();
  const [owner, repo] = repoFullName.split('/');

  await prisma.analysis.update({
    where: { id: analysisId },
    data: { status: 'processing' },
  });

  let checkRunId: number | null = null;
  let llmTier1Calls = 0;
  let llmTier2Calls = 0;
  let estimatedCost = 0;

  try {
    const octokit = await getInstallationOctokit(installationId);
    const repoConfig = await fetchRepoConfig(octokit, owner, repo, defaultBranch);
    const checkRunManager = new CheckRunManager(octokit);

    checkRunId = job.data.checkRunId ?? (await checkRunManager.createCheckRun({ owner, repo, sha: commitSha })).id;
    if (!job.data.checkRunId) {
      await job.updateData({ ...job.data, checkRunId });
    }

    // Paginate: a single page is only 30 files, which silently skipped the rest of large PRs.
    const files = await octokit.paginate(octokit.pulls.listFiles, {
      owner,
      repo,
      pull_number: prNumber,
      per_page: 100,
    });

    const prFiles = await loadFileContents(
      octokit,
      owner,
      repo,
      prNumber,
      commitSha,
      files.filter((f) => f.status !== 'removed')
    );

    // The repo tree (plus the PR file list) tells the engine which Python
    // modules are first-party, so they are never looked up on PyPI.
    const analysis = await analyzePullRequest({
      files: prFiles,
      repoPaths: await listRepoPaths(octokit, owner, repo, commitSha),
      config: repoConfig,
      registry: registryClient,
      // Read from the default branch so a PR cannot mute its own findings.
      decisions: await fetchDecisions(octokit, owner, repo, defaultBranch),
    });
    if (analysis.osvError) {
      console.error('[Worker] OSV scan failed, continuing:', analysis.osvError);
    }
    const allFindings: FindingInput[] = [...analysis.findings];
    const { importedPackages } = analysis;

    try {
      const llmRouter = createLlmRouter();
      const llmResult = await llmRouter.analyzeDiff({
        files: prFiles.filter((f) => f.patch).map((f) => ({ filename: f.filename, patch: f.patch })),
        deterministicFindings: allFindings,
      });
      allFindings.push(...llmResult.findings);
      llmTier1Calls += llmResult.tier1Calls;
      llmTier2Calls += llmResult.tier2Calls;
      estimatedCost += llmResult.estimatedCost;
    } catch (llmError) {
      console.error('[Worker] LLM analysis failed, continuing with deterministic findings:', llmError);
    }

    // Replace any findings left over from a previous attempt of this job so
    // BullMQ retries stay idempotent.
    await prisma.$transaction([
      prisma.finding.deleteMany({ where: { analysisId } }),
      prisma.finding.createMany({
        data: allFindings.map((finding) => ({
          analysisId,
          ruleId: finding.ruleId,
          type: finding.type,
          severity: finding.severity,
          confidence: finding.confidence,
          filePath: finding.filePath,
          lineStart: finding.lineStart,
          lineEnd: finding.lineEnd,
          title: finding.title,
          description: finding.description,
          codeSnippet: finding.codeSnippet,
        })),
      }),
    ]);

    await prisma.analysis.update({
      where: { id: analysisId },
      data: {
        status: 'completed',
        completedAt: new Date(),
        llmTier1Calls,
        llmTier2Calls,
        estimatedCost,
      },
    });

    const dbFindings = await prisma.finding.findMany({
      where: { analysisId },
    });

    const modelLabel = resolveModelLabel(env.VOUCH_MODE, llmTier1Calls, llmTier2Calls);

    const gate = repoConfig.gate === 'off' ? undefined : evaluateMaintainerGate({
      // every changed file (renames/binaries carry no patch) so test files count
      files: files
        .filter((f) => f.status !== 'removed')
        .map((f) => ({ filename: f.filename, patch: f.patch })),
      prTitle: job.data.prTitle ?? '',
      prBody: job.data.prBody,
      authorAssociation: job.data.authorAssociation ?? 'NONE',
      findings: allFindings,
      config: repoConfig,
      unchecked: analysis.unchecked,
    });

    await checkRunManager.updateCheckRun(
      checkRunId,
      { owner, repo, sha: commitSha },
      dbFindings,
      {
        analysisId,
        model: modelLabel,
        confidence: env.LLM_CONFIDENCE_THRESHOLD,
        llmTier1Calls,
        llmTier2Calls,
        estimatedCost,
        gate,
        unchecked: analysis.unchecked,
        suppressedCount: analysis.suppressed.length,
      }
    );

    const comment = formatPRComment(dbFindings, {
      analysisId,
      model: modelLabel,
      confidence: env.LLM_CONFIDENCE_THRESHOLD,
      llmTier1Calls,
      llmTier2Calls,
      estimatedCost,
      prNumber,
      dashboardBaseUrl: env.VOUCH_DASHBOARD_URL,
      gate,
      suppressedCount: analysis.suppressed.length,
      unchecked: analysis.unchecked,
    });

    // A clean PR gets no new comment, but a stale one must not keep claiming problems.
    await upsertVouchComment(
      octokit,
      owner,
      repo,
      prNumber,
      comment ?? formatResolvedComment(),
      { createIfMissing: comment !== null }
    );

    auditLogger.log('analysis_completed', {
      analysisId,
      installationId,
      findingsCount: allFindings.length,
      qualityFindingsCount: analysis.qualityFindingsCount,
      importedPackagesCount: importedPackages.length,
      llmTier1Calls,
      llmTier2Calls,
      estimatedCost,
    });

    return {
      success: true,
      findingsCount: allFindings.length,
      analysisId,
    };

  } catch (error) {
    console.error('Analysis failed:', error);

    await prisma.analysis.update({
      where: { id: analysisId },
      data: {
        status: 'error',
        completedAt: new Date(),
      },
    });

    if (checkRunId) {
      try {
        const octokit = await getInstallationOctokit(installationId);
        const checkRunManager = new CheckRunManager(octokit);
        await checkRunManager.completeCheckRun(
          checkRunId,
          { owner, repo, sha: commitSha },
          false,
          error instanceof Error ? error.message : 'Analysis failed'
        );
      } catch (checkError) {
        console.error('Failed to update check run:', checkError);
      }
    }

    auditLogger.log('analysis_failed', {
      analysisId,
      installationId,
      error: error instanceof Error ? error.message : 'Unknown error',
    });

    throw error;
  }
}, {
  connection: redis,
  // The free tier has 512 MB; each job holds a whole pull request in memory.
  concurrency: 2,
});

/**
 * Update Vouch's existing PR comment when one exists (found via hidden marker),
 * otherwise create one. Keeps `synchronize` pushes from stacking duplicate comments.
 */
async function upsertVouchComment(
  octokit: Awaited<ReturnType<typeof getInstallationOctokit>>,
  owner: string,
  repo: string,
  prNumber: number,
  body: string,
  { createIfMissing }: { createIfMissing: boolean }
): Promise<void> {
  const { data: comments } = await octokit.issues.listComments({
    owner,
    repo,
    issue_number: prNumber,
    per_page: 100,
  });

  const existing = comments.find((c) => c.body?.includes(VOUCH_COMMENT_MARKER));

  if (existing) {
    await octokit.issues.updateComment({
      owner,
      repo,
      comment_id: existing.id,
      body,
    });
  } else if (createIfMissing) {
    await octokit.issues.createComment({
      owner,
      repo,
      issue_number: prNumber,
      body,
    });
  }
}

/** Lockfile diffs are routinely withheld and hold nothing the line rules read. */
const LOCKFILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|poetry\.lock|uv\.lock|Cargo\.lock|go\.sum)$/;
const MAX_CONTENT_BYTES = 1_000_000;
const MAX_CONTENT_FILES = 40;

type ListedFile = { filename: string; status: string; patch?: string; changes: number; previous_filename?: string };

/**
 * Adds whole-file contents where the diff is not enough: package.json (parsed at
 * both versions) and files too large for GitHub to send a diff for.
 */
async function loadFileContents(
  octokit: Awaited<ReturnType<typeof getInstallationOctokit>>,
  owner: string,
  repo: string,
  prNumber: number,
  head: string,
  files: ListedFile[]
): Promise<EngineFile[]> {
  let mergeBase: string | undefined;
  const base = async (): Promise<string> => {
    if (!mergeBase) {
      const { data: pr } = await octokit.pulls.get({ owner, repo, pull_number: prNumber });
      const { data } = await octokit.repos.compareCommitsWithBasehead({
        owner,
        repo,
        basehead: `${pr.base.sha}...${head}`,
        per_page: 1,
      });
      mergeBase = data.merge_base_commit.sha;
    }
    return mergeBase;
  };
  const read = async (path: string, ref: string): Promise<string | undefined> => {
    try {
      const { data } = await octokit.repos.getContent({ owner, repo, path, ref });
      if (Array.isArray(data) || data.type !== 'file' || data.size > MAX_CONTENT_BYTES || data.encoding !== 'base64') {
        return undefined;
      }
      return Buffer.from(data.content, 'base64').toString('utf8');
    } catch (error) {
      console.error(`[Worker] could not read ${path}@${ref}:`, error);
      return undefined;
    }
  };

  const out: EngineFile[] = [];
  let fetched = 0;
  for (const f of files) {
    const file: EngineFile = { filename: f.filename, status: f.status, patch: f.patch ?? '' };
    const omitted = !f.patch && f.changes > 0 && !LOCKFILE.test(f.filename);
    if (omitted) {
      file.omitted = true;
    }
    if ((omitted || isPackageJsonPath(f.filename)) && fetched < MAX_CONTENT_FILES) {
      fetched++;
      const content = await read(f.filename, head);
      const baseContent =
        content === undefined || f.status === 'added' ? null : await read(f.previous_filename ?? f.filename, await base());
      // Without the base version every line would look new, so leave the file as it is.
      if (content !== undefined && baseContent !== undefined) {
        file.content = content;
        file.baseContent = baseContent;
      }
    }
    out.push(file);
  }
  return out;
}

/** All file paths of the repository at `sha` (empty on failure or oversized trees). */
async function listRepoPaths(
  octokit: Awaited<ReturnType<typeof getInstallationOctokit>>,
  owner: string,
  repo: string,
  sha: string
): Promise<string[]> {
  try {
    const { data } = await octokit.git.getTree({ owner, repo, tree_sha: sha, recursive: 'true' });
    return data.tree.flatMap((entry) => (entry.path ? [entry.path] : []));
  } catch (error) {
    console.error('[Worker] repo tree unavailable, using the PR file list only:', error);
    return [];
  }
}

worker.on('completed', (job) => {
  console.log(`Job ${job.id} completed:`, job.returnvalue);
});

worker.on('failed', (job, error) => {
  console.error(`Job ${job?.id} failed:`, error);
  // A stalled job (crash, out of memory) never reaches the catch block above.
  if (job?.data.checkRunId && job.finishedOn) {
    void closeAbandonedCheck(job.data, error).catch((e) => console.error('Failed to close check run:', e));
  }
});

async function closeAbandonedCheck(data: AnalysisJob, error: Error): Promise<void> {
  const [owner, repo] = data.repoFullName.split('/');
  const octokit = await getInstallationOctokit(data.installationId);
  const { data: check } = await octokit.checks.get({ owner, repo, check_run_id: data.checkRunId! });
  if (check.status !== 'completed') {
    await new CheckRunManager(octokit).completeCheckRun(
      data.checkRunId!,
      { owner, repo, sha: data.commitSha },
      false,
      error.message
    );
  }
}

console.log('Analysis worker started');

onShutdown(async () => {
  console.log('Shutting down worker...');
  await worker.close();
});
