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

    const checkRun = await checkRunManager.createCheckRun({
      owner,
      repo,
      sha: commitSha,
    });
    checkRunId = checkRun.id;

    // Paginate: a single page is only 30 files, which silently skipped the rest of large PRs.
    const files = await octokit.paginate(octokit.pulls.listFiles, {
      owner,
      repo,
      pull_number: prNumber,
      per_page: 100,
    });

    const prFiles = files
      .filter((f) => f.status !== 'removed')
      .map((f) => ({ filename: f.filename, patch: f.patch ?? '', status: f.status }));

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
  concurrency: 5,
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
});

console.log('Analysis worker started');

process.on('SIGTERM', async () => {
  console.log('Shutting down worker...');
  await worker.close();
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('Shutting down worker...');
  await worker.close();
  process.exit(0);
});
