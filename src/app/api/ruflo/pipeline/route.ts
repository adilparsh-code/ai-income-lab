import { NextResponse } from 'next/server';
import { runPipeline, type PipelineRequest, type PipelineRunResult } from '@/lib/ruflo/orchestrator';
import { evaluateHalalExecution, type HalalExecutionDecision } from '@/lib/halal-execution-gate';
import { logger } from '@/lib/server-log';
import { PIPELINE_ORDER, type PipelineStage } from '@/lib/ruflo/pipeline-logic';
import { guardOperatorEndpoint, readJsonBody, type BodyGuardVerdict } from '@/lib/security/guard';

type OperatorGuard = { response: unknown; status: number } | { response?: undefined; status?: undefined };
export interface RufloPipelineRouteDependencies {
  guard: (request: Request) => Promise<OperatorGuard>;
  readBody: (request: Request, options: { surface: string; maxChars: number }) => Promise<BodyGuardVerdict>;
  evaluate: (input: { objective: string; extraText: string; opportunityId?: string }) => Promise<HalalExecutionDecision>;
  runPipeline: (input: PipelineRequest) => Promise<PipelineRunResult>;
}

const productionDependencies: RufloPipelineRouteDependencies = {
  guard: (request) => guardOperatorEndpoint(request, 'api:ruflo/pipeline', { max: 15, windowSeconds: 60 }),
  readBody: readJsonBody,
  evaluate: evaluateHalalExecution,
  runPipeline,
};

/** Parse the stages option: array of known stages; anything else → full loop. */
function parseStages(value: unknown): PipelineStage[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const valid = value.filter(
    (s): s is PipelineStage => typeof s === 'string' && (PIPELINE_ORDER as string[]).includes(s),
  );
  return valid.length > 0 ? valid : undefined;
}

export function createRufloPipelinePost(dependencies: RufloPipelineRouteDependencies) {
  return async function POST(request: Request) {
    const guard = await dependencies.guard(request);
    if ('response' in guard) {
      return NextResponse.json(guard.response, { status: guard.status });
    }

    const bodyGuard = await dependencies.readBody(request, { surface: 'api:ruflo/pipeline', maxChars: 10_000 });
    if (!bodyGuard.ok) {
      logger.warn('Ruflo pipeline rejected: unsafe body', { status: bodyGuard.status });
      return NextResponse.json({ success: false, error: bodyGuard.error }, { status: bodyGuard.status });
    }
    const raw = bodyGuard.value;
    const pipelineRequest: PipelineRequest = {
      objective: typeof raw.objective === 'string' ? raw.objective : '',
      ...(typeof raw.opportunityId === 'string' && raw.opportunityId.length > 0
        ? { opportunityId: raw.opportunityId } : {}),
      ...(Array.isArray(raw.halalRequirements) && raw.halalRequirements.every((r) => typeof r === 'string')
        ? { halalRequirements: raw.halalRequirements as string[] } : {}),
      ...(parseStages(raw.stages) ? { stages: parseStages(raw.stages) } : {}),
    };

    if (pipelineRequest.objective.trim().length === 0 && !pipelineRequest.opportunityId) {
      return NextResponse.json({ success: false, opportunityId: null }, { status: 400 });
    }

    const gate = await dependencies.evaluate({
      objective: pipelineRequest.objective,
      extraText: (pipelineRequest.halalRequirements ?? []).join(' '),
      opportunityId: pipelineRequest.opportunityId,
    });
    if (!gate.allowed) {
      const blocked = gate.status === 'NOT_ALLOWED';
      return NextResponse.json({
        success: false,
        status: blocked ? 'BLOCKED' : 'HUMAN_REVIEW',
        humanReviewRequired: !blocked,
        reasoning: blocked
          ? 'Pipeline blocked by halal compliance screening; no agent or AI provider was invoked.'
          : 'Pipeline held for qualified human review; no agent or AI provider was invoked. ' + gate.reasons.join('; '),
        steps: [],
      }, { status: blocked ? 409 : 202 });
    }

    logger.info('Ruflo pipeline started', {
      opportunityId: pipelineRequest.opportunityId ?? null,
      stages: pipelineRequest.stages ?? 'full',
    });
    try {
      const result = await dependencies.runPipeline(pipelineRequest);
      return NextResponse.json({ success: result.status !== 'FAILED', ...result });
    } catch (error) {
      logger.error('Ruflo pipeline failed unexpectedly', error);
      return NextResponse.json(
        { success: false, error: 'An unexpected error occurred while running the pipeline' },
        { status: 500 },
      );
    }
  };
}

export const POST = createRufloPipelinePost(productionDependencies);
