import { NextResponse } from 'next/server';
import { runPipeline, type PipelineRequest } from '@/lib/ruflo/orchestrator';
import { evaluateHalalExecution } from '@/lib/halal-execution-gate';
import { logger } from '@/lib/server-log';
import { PIPELINE_ORDER, type PipelineStage } from '@/lib/ruflo/pipeline-logic';
import { guardOperatorEndpoint, readJsonBody } from '@/lib/security/guard';

/** Parse the stages option: array of known stages; anything else → full loop. */
function parseStages(value: unknown): PipelineStage[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const valid = value.filter(
    (s): s is PipelineStage => typeof s === 'string' && (PIPELINE_ORDER as string[]).includes(s),
  );
  return valid.length > 0 ? valid : undefined;
}

/**
 * Ruflo orchestration entry point. Thin HTTP surface over the bounded pipeline
 * orchestrator — the orchestrator owns routing and safety gates; this route
 * only validates input shape and maps errors safely.
 */
export async function POST(request: Request) {
  // SECURITY: orchestrator entry point is operator-only (rate-limited,
  // fail-closed) — pipeline execution is privileged business control.
  const guard = await guardOperatorEndpoint(request, 'api:ruflo/pipeline', { max: 15, windowSeconds: 60 });
  if ('response' in guard) {
    return NextResponse.json(guard.response, { status: guard.status });
  }

  const bodyGuard = await readJsonBody(request, { surface: 'api:ruflo/pipeline', maxChars: 10_000 });
  if (!bodyGuard.ok) {
    logger.warn('Ruflo pipeline rejected: unsafe body', { status: bodyGuard.status });
    return NextResponse.json(
      { success: false, error: bodyGuard.error },
      { status: bodyGuard.status }
    );
  }
  const raw = bodyGuard.value;
  const pipelineRequest: PipelineRequest = {
    objective: typeof raw.objective === 'string' ? raw.objective : '',
    ...(typeof raw.opportunityId === 'string' && raw.opportunityId.length > 0
      ? { opportunityId: raw.opportunityId }
      : {}),
    ...(Array.isArray(raw.halalRequirements) &&
    raw.halalRequirements.every((r) => typeof r === 'string')
      ? { halalRequirements: raw.halalRequirements as string[] }
      : {}),
    ...(parseStages(raw.stages) ? { stages: parseStages(raw.stages) } : {}),
  };

  if (pipelineRequest.objective.trim().length === 0 && !pipelineRequest.opportunityId) {
    return NextResponse.json(
      { success: false, opportunityId: null },
      { status: 400 }
    );
  }

  const gate = await evaluateHalalExecution({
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
    const result = await runPipeline(pipelineRequest);
    return NextResponse.json({ success: result.status !== 'FAILED', ...result });
  } catch (error) {
    // Never leak stack traces, secrets, or internal details to the client.
    logger.error('Ruflo pipeline failed unexpectedly', error);
    return NextResponse.json(
      { success: false, error: 'An unexpected error occurred while running the pipeline' },
      { status: 500 }
    );
  }
}

describe('pipeline boundary with array context', () => {
  it('passes bounded halalRequirements arrays to the gate and prevents dispatch for a review hit', async () => {
    let calls=0;
    const result=await executePipelineRunWithDependencies(
      {objective:'Review a business plan', halalRequirements:['conventional finance lending']},
      {
        evaluate: async (input) => /conventional finance/i.test(input.extraText)
          ? {allowed:false,status:'REVIEW_REQUIRED',reasons:['array review']}
          : {allowed:true,status:'HALAL',reasons:[]},
        runPipeline: async () => {calls++; throw new Error('unexpected dispatch');},
      },
    );
    assert.equal(result.ok,true);
    if(result.ok){assert.equal(result.run.status,'HUMAN_REVIEW');assert.equal(result.run.executionTime,0);}
    assert.equal(calls,0);
  });
});
