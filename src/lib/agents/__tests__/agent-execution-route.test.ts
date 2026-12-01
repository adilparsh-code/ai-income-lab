import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createAgentExecutionHandler, type AgentExecutionHandlerDependencies } from '@/app/api/agents/execute/route';
import type { AgentResult } from '../types';
import type { HalalExecutionInput } from '@/lib/halal-execution-gate';

function makeHandler(verdict: 'NOT_ALLOWED' | 'REVIEW_REQUIRED' | 'HALAL') {
  let registryCalls = 0;
  let screenedInput: HalalExecutionInput | undefined;

  const dependencies: AgentExecutionHandlerDependencies = {
    guard: async () => ({}),
    readBody: async () => ({
      ok: true,
      value: {
        agentType: 'research',
        action: 'execute_research',
        input: {
          researchObjective: 'Research a digital learning product',
          opportunityId: 'opp-from-input',
        },
      },
    }),
    evaluate: async (input) => {
      screenedInput = input;
      return verdict === 'HALAL'
        ? { allowed: true, status: 'HALAL', reasons: [] }
        : { allowed: false, status: verdict, reasons: ['deterministic test verdict'] };
    },
    executeAgent: async () => {
      registryCalls += 1;
      const result: AgentResult = {
        success: true,
        output: { marker: 'agent-was-executed' },
        reasoning: 'ok',
        evidenceType: 'AI_INFERENCE',
        executionTime: 1,
      };
      return result;
    },
  };

  return {
    handler: createAgentExecutionHandler(dependencies),
    getRegistryCalls: () => registryCalls,
    getScreenedInput: () => screenedInput,
  };
}

describe('POST /api/agents/execute halal boundary', () => {
  it('returns the AgentResult-compatible 409 envelope and never invokes the registry for NOT_ALLOWED', async () => {
    const test = makeHandler('NOT_ALLOWED');
    const response = await test.handler(new Request('https://app.local/api/agents/execute', {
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
    assert.equal(body.humanReviewRequired, false);
    assert.equal(test.getRegistryCalls(), 0);
  });

  it('returns the 202 HUMAN_REVIEW envelope and never invokes the registry', async () => {
    const test = makeHandler('REVIEW_REQUIRED');
    const response = await test.handler(new Request('https://app.local/api/agents/execute', {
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
    assert.equal(test.getRegistryCalls(), 0);
  });

  it('passes an opportunityId nested in input to the pre-execution gate', async () => {
    const test = makeHandler('REVIEW_REQUIRED');
    await test.handler(new Request('https://app.local/api/agents/execute', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }));
    assert.equal(test.getScreenedInput()?.opportunityId, 'opp-from-input');
    assert.equal(test.getRegistryCalls(), 0);
  });

  it('dispatches exactly once only after the gate explicitly allows execution', async () => {
    const test = makeHandler('HALAL');
    const response = await test.handler(new Request('https://app.local/api/agents/execute', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }));
    assert.equal(response.status, 200);
    assert.equal(test.getRegistryCalls(), 1);
  });
});
