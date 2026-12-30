import type { PipelineRequest, PipelineRunResult } from '@/lib/ruflo/orchestrator';
import type { HalalExecutionDecision } from '@/lib/halal-execution-gate';
import {
  computeStageProgress,
  collectFindings,
  classifyRunProvenance,
} from '@/lib/ruflo/pipeline-logic';

export type ExecutePipelineResult =
  | { ok: true; run: PipelineRunResult }
  | { ok: false; error: string };

export interface PipelineExecutionDependencies {
  evaluate: (input: { objective: string; extraText: string; opportunityId?: string }) => Promise<HalalExecutionDecision>;
  runPipeline: (input: PipelineRequest) => Promise<PipelineRunResult>;
}
export interface AdminGuardedPipelineDependencies extends PipelineExecutionDependencies {
  requireAdmin: () => Promise<unknown>;
}

export async function executeAdminGuardedPipelineRun(
  input: PipelineRequest,
  dependencies: AdminGuardedPipelineDependencies,
): Promise<ExecutePipelineResult> {
  await dependencies.requireAdmin();
  return executePipelineRunWithDependencies(input, dependencies);
}

/**
 * Pure adapter below auth; a deny/review decision returns a serializable
 * envelope and never invokes the orchestrator.
 */
export async function executePipelineRunWithDependencies(
  input: PipelineRequest,
  dependencies: PipelineExecutionDependencies,
): Promise<ExecutePipelineResult> {
  if (
    typeof input?.objective !== 'string' ||
    (typeof input.opportunityId !== 'string' && input.objective.trim().length === 0)
  ) {
    return { ok: false, error: 'Select an opportunity or provide an objective to run the pipeline.' };
  }

  const gate = await dependencies.evaluate({
    objective: input.objective,
    extraText: (input.halalRequirements ?? []).join(' '),
    opportunityId: input.opportunityId,
  });
  if (!gate.allowed) {
    const blocked = gate.status === 'NOT_ALLOWED';
    const emptyFindings = collectFindings([]);
    const progress = computeStageProgress([]);
    return {
      ok: true,
      run: {
        status: blocked ? 'BLOCKED' : 'HUMAN_REVIEW',
        opportunityId: input.opportunityId,
        objective: input.objective,
        lifecycleStage: 'RESEARCH',
        lifecycleRationale: 'Pipeline was stopped before execution by the halal compliance gate.',
        steps: [],
        progress: progress.map((stage) => ({
          ...stage,
          state: 'SKIPPED',
          note: blocked ? 'Not run: prohibited activity was identified by halal screening.'
            : 'Not run: qualified human halal review is required.',
        })),
        experimentPlan: [],
        findings: emptyFindings,
        provenance: classifyRunProvenance([]),
        reasoning: blocked
          ? 'Pipeline blocked by halal compliance screening; no agent or AI provider was invoked.'
          : 'Pipeline held for qualified human review; no agent or AI provider was invoked. ' + gate.reasons.join('; '),
        humanReviewRequired: !blocked,
        executionTime: 0,
      },
    };
  }
  const run = await dependencies.runPipeline(input);
  return { ok: true, run };
}
