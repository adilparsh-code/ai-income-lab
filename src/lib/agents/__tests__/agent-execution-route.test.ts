import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createAgentExecutionHandler, type AgentExecutionHandlerDependencies } from '../agent-execution-handler';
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


import { agentRegistry } from '../agent-registry';
import type { AgentRequest } from '../types';

describe('AgentRegistry final halal execution boundary', () => {
  for (const verdict of ['NOT_ALLOWED', 'REVIEW_REQUIRED'] as const) {
    it(`never invokes agent.execute() for ${verdict}`, async () => {
      const agent = agentRegistry.getAgent('research');
      assert.ok(agent, 'research agent must be registered');

      let executeCalls = 0;
      const originalExecute = agent.execute;
      agent.execute = async (_request: AgentRequest) => {
        executeCalls += 1;
        throw new Error('agent.execute must not run when the halal gate blocks');
      };

      try {
        const result = await agentRegistry.executeAgent({
          agentType: 'research',
          action: verdict === 'NOT_ALLOWED'
            ? 'Research a casino betting platform'
            : 'Evaluate conventional finance products',
          input: {},
        });

        assert.equal(result.success, false);
        assert.equal(
          result.error,
          verdict === 'NOT_ALLOWED' ? 'HALAL_NOT_ALLOWED' : 'HALAL_REVIEW_REQUIRED',
        );
        assert.equal(result.executionTime, 0);
        assert.equal(executeCalls, 0, 'the final registry boundary must stop before agent execution');
      } finally {
        agent.execute = originalExecute;
      }
    });
  }
});

describe('array-valued safety context', () => {
  it('screens constraints[] at the HTTP boundary and never invokes the registry', async () => {
    let registryCalls = 0;
    let gateInput: HalalExecutionInput | undefined;
    const handler = createAgentExecutionHandler({
      guard: async () => ({}),
      readBody: async () => ({ ok: true, value: {
        agentType: 'product', action: 'create_product',
        input: { productObjective: 'Build an education app', constraints: ['casino betting integration'] },
      } }),
      evaluate: async (input) => {
        gateInput = input;
        const blocked = /casino|betting/i.test(input.extraText ?? '');
        return blocked
          ? { allowed: false, status: 'NOT_ALLOWED', reasons: ['array item screened'] }
          : { allowed: true, status: 'HALAL', reasons: [] };
      },
      executeAgent: async () => { registryCalls++; return { success: true, output: {}, reasoning: 'ok', evidenceType: 'AI_INFERENCE', executionTime: 1 }; },
    });
    const response = await handler(new Request('https://app.local/api/agents/execute', { method: 'POST', body: '{}' }));
    assert.equal(response.status, 409);
    assert.match(gateInput?.extraText ?? '', /constraints: casino betting integration/i);
    assert.equal(registryCalls, 0);
  });
});

describe('AgentRegistry array-valued final gate', () => {
  it('does not dispatch when prohibited terms are nested in constraints[]', async () => {
    const agent = agentRegistry.getAgent('research');
    assert.ok(agent);
    let calls=0; const original=agent.execute;
    agent.execute=async()=>{calls++; throw new Error('unexpected dispatch');};
    try {
      const result=await agentRegistry.executeAgent({agentType:'research',action:'build a learning product',input:{constraints:['casino betting integration']}});
      assert.equal(result.success,false);
      assert.equal(result.error,'HALAL_NOT_ALLOWED');
      assert.equal(result.executionTime,0);
      assert.equal(calls,0);
    } finally { agent.execute=original; }
  });
});
