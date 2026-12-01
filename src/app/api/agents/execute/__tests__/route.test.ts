import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

const agentExecute = mock.fn(async () => ({
  success: true,
  output: { marker: 'agent-was-executed' },
  reasoning: 'ok',
  evidenceType: 'AI_INFERENCE' as const,
  executionTime: 1,
}));

mock.module('@/lib/security/guard', {
  namedExports: {
    guardBrowserOrOperator: async () => ({}),
    readJsonBody: async () => ({
      ok: true,
      value: {
        agentType: 'research',
        action: 'execute_research',
        input: { researchObjective: 'Research a casino betting platform' },
      },
    }),
  },
});
mock.module('@/lib/halal-execution-gate', {
  namedExports: {
    evaluateHalalExecution: async () => ({
      allowed: false,
      status: 'NOT_ALLOWED',
      reasons: ['prohibited activity'],
    }),
  },
});
mock.module('@/lib/agents/agent-registry', {
  namedExports: {
    agentRegistry: { executeAgent: agentExecute },
  },
});

describe('POST /api/agents/execute halal boundary', () => {
  it('returns the existing AgentResult-compatible body and never invokes the registry on NOT_ALLOWED', async () => {
    const { POST } = await import('../route');
    const response = await POST(new Request('https://app.local/api/agents/execute', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }));
    const body = await response.json() as Record<string, unknown>;

    assert.equal(response.status, 409);
    assert.equal(body.success, false);
    assert.equal(body.error, 'HALAL_NOT_ALLOWED');
    assert.equal(body.halalStatus, 'NOT_ALLOWED');
    assert.equal(typeof body.reasoning, 'string');
    assert.equal(body.output !== null && typeof body.output === 'object', true);
    assert.equal(agentExecute.mock.callCount(), 0);

  it('returns an explicit HUMAN_REVIEW envelope and does not invoke the registry', async () => {
    const { POST } = await import('../route');
    const { evaluateHalalExecution } = await import('@/lib/halal-execution-gate');
    const original = evaluateHalalExecution;
    // The test module's first test already exercises NOT_ALLOWED. The gate
    // result is changed only for this invocation via a module mock.
    mock.method(
      await import('@/lib/halal-execution-gate'),
      'evaluateHalalExecution',
      async () => ({
        allowed: false,
        status: 'REVIEW_REQUIRED' as const,
        reasons: ['human review required'],
      }),
    );
    const response = await POST(new Request('https://app.local/api/agents/execute', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }));
    const body = await response.json() as Record<string, unknown>;

    assert.equal(response.status, 202);
    assert.equal(body.success, false);
    assert.equal(body.error, 'HALAL_REVIEW_REQUIRED');
    assert.equal(body.halalStatus, 'REVIEW_REQUIRED');
    assert.equal(body.humanReviewRequired, true);
    assert.equal(agentExecute.mock.callCount(), 0);
    void original;
  });
  });
});
