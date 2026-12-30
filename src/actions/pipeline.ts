'use server';

import { db } from '@/lib/db';
import { revalidatePath } from 'next/cache';
import { runPipeline } from '@/lib/ruflo/orchestrator';
import { evaluateHalalExecution } from '@/lib/halal-execution-gate';
import type { PipelineRequest } from '@/lib/ruflo/orchestrator';
import { executeAdminGuardedPipelineRun, type ExecutePipelineResult } from './pipeline-execution';
import { logger } from '@/lib/server-log';
import { requireAdminAction } from '@/lib/agency/action-guard';

/** Lean opportunity list for the pipeline selector. */
export interface PipelineOpportunityOption {
  id: string;
  title: string;
  status: string;
  halalStatus: string;
  overallScore: number;
}

export async function getPipelineOpportunities(): Promise<PipelineOpportunityOption[]> {
  await requireAdminAction();
  const opportunities = await db.opportunity.findMany({
    select: {
      id: true,
      title: true,
      status: true,
      halalStatus: true,
      overallScore: true,
    },
    orderBy: { overallScore: 'desc' },
  });
  return opportunities;
}

/** Serializable run history row for dashboards. */
export interface PipelineRunSummary {
  id: string;
  opportunityId: string | null;
  opportunityTitle: string | null;
  objective: string;
  currentStage: string;
  status: string;
  startedAt: string;
  durationMs: number | null;
}

export async function getRecentPipelineRuns(limit = 5): Promise<PipelineRunSummary[]> {
  await requireAdminAction();
  const runs = await db.pipelineRun.findMany({
    orderBy: { startedAt: 'desc' },
    take: limit,
    include: { opportunity: { select: { title: true } } },
  });
  return runs.map((run) => ({
    id: run.id,
    opportunityId: run.opportunityId,
    opportunityTitle: run.opportunity?.title ?? null,
    objective: run.objective,
    currentStage: run.currentStage,
    status: run.status,
    startedAt: run.startedAt.toISOString(),
    durationMs: run.durationMs,
  }));
}

/**
 * Execute one bounded Opportunity → Product pipeline run from the UI.
 * The orchestrator owns routing, halal gates, provenance, and persistence;
 * this action only adapts between client and server and surfaces errors safely.
 */
export async function executePipelineRun(
  input: PipelineRequest,
): Promise<ExecutePipelineResult> {
  try {
    const result = await executeAdminGuardedPipelineRun(input, {
      requireAdmin: requireAdminAction,
      evaluate: evaluateHalalExecution,
      runPipeline,
    });
    if (result.ok && result.run.status !== 'BLOCKED' && result.run.status !== 'HUMAN_REVIEW') {
      revalidatePath('/pipeline');
      revalidatePath('/');
    }
    return result;
  } catch (error) {
    logger.error('Pipeline action failed', error);
    return {
      ok: false,
      error:
        'The pipeline could not be executed due to an unexpected error. Check the server logs or try again.',
    };
  }
}
