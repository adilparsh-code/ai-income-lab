import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRufloPipelinePost } from '../route';
import type { PipelineRequest, PipelineRunResult } from '@/lib/ruflo/orchestrator';

const emptyRun = {
  status: 'COMPLETED',
  objective: 'A safe learning platform',
  lifecycleStage: 'RESEARCH',
  lifecycleRationale: 'test',
  steps: [],
  progress: [],
  experimentPlan: [],
  findings: {},
  provenance: 'AI_INFERENCE',
  reasoning: 'test',
  humanReviewRequired: false,
  executionTime: 1,
} as unknown as PipelineRunResult;

describe('POST /api/ruflo/pipeline dependency boundary', () => {
  it('refuses a failed operator guard before body parsing or dispatch', async () => {
    let parseCalls = 0;
    let pipelineCalls = 0;
    const post = createRufloPipelinePost({
      guard: async () => ({ response: { ok: false as const, error: 'unauthorized' }, status: 401 }),
      readBody: async () => { parseCalls++; return { ok: true, value: { objective: 'safe' } }; },
      evaluate: async () => ({ allowed: true, status: 'HALAL', reasons: [] }),
      runPipeline: async () => { pipelineCalls++; return emptyRun; },
    });
    const response = await post(new Request('https://app.local/api/ruflo/pipeline', { method: 'POST' }));
    assert.equal(response.status, 401);
    assert.equal(parseCalls, 0);
    assert.equal(pipelineCalls, 0);
  });

  it('returns BLOCKED and never dispatches when the shared gate rejects the request', async () => {
    let pipelineCalls = 0;
    let gateCalls = 0;
    const post = createRufloPipelinePost({
      guard: async () => ({ identity: 'test-operator', ip: '127.0.0.1' }),
      readBody: async () => ({ ok: true, value: { objective: 'Create a casino product' } }),
      evaluate: async () => { gateCalls++; return { allowed: false, status: 'NOT_ALLOWED', reasons: ['prohibited'] }; },
      runPipeline: async (_input: PipelineRequest) => { pipelineCalls++; return emptyRun; },
    });
    const response = await post(new Request('https://app.local/api/ruflo/pipeline', { method: 'POST' }));
    const body = await response.json() as Record<string, unknown>;
    assert.equal(response.status, 409);
    assert.equal(body.status, 'BLOCKED');
    assert.equal(gateCalls, 1);
    assert.equal(pipelineCalls, 0);
  });

  it('dispatches once only after operator, body and halal checks all pass', async () => {
    let pipelineCalls = 0;
    const post = createRufloPipelinePost({
      guard: async () => ({ identity: 'test-operator', ip: '127.0.0.1' }),
      readBody: async () => ({ ok: true, value: { objective: 'Build a study planner' } }),
      evaluate: async () => ({ allowed: true, status: 'HALAL', reasons: [] }),
      runPipeline: async () => { pipelineCalls++; return emptyRun; },
    });
    const response = await post(new Request('https://app.local/api/ruflo/pipeline', { method: 'POST' }));
    assert.equal(response.status, 200);
    assert.equal(pipelineCalls, 1);
  });
});
