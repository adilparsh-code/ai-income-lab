import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { agentRegistry } from '../agent-registry';
import type { AgentRequest, AgentResult } from '../types';

describe('AgentRegistry final halal gate', () => {
  const blockedRequests: AgentRequest[] = [
    {
      agentType: 'research',
      action: 'run research',
      input: { researchObjective: 'Research educational demand', geography: 'gambling' },
    },
    {
      agentType: 'product',
      action: 'build product',
      input: { productObjective: 'Build a planner', constraints: ['gambling casino'] },
    },
    {
      agentType: 'research',
      action: 'run research',
      input: { researchObjective: 'Research demand', constraints: ['interest-based finance'] },
    },
  ];

  for (const request of blockedRequests) {
    it(`refuses ${request.agentType} requests before agent.execute when content is unsafe`, async () => {
      const agent = agentRegistry.getAgent(request.agentType);
      assert.ok(agent);
      const originalExecute = agent.execute.bind(agent);
      let calls = 0;
      agent.execute = async (): Promise<AgentResult> => {
        calls += 1;
        throw new Error('provider/agent dispatch must not occur');
      };
      try {
        const result = await agentRegistry.executeAgent(request);
        assert.equal(calls, 0);
        assert.equal(result.success, false);
        assert.ok(result.error === 'HALAL_NOT_ALLOWED' || result.error === 'HALAL_REVIEW_REQUIRED');
      } finally {
        agent.execute = originalExecute;
      }
    });
  }

  it('refuses malformed array entries before agent.execute', async () => {
    const agent = agentRegistry.getAgent('product');
    assert.ok(agent);
    const originalExecute = agent.execute;
    let calls = 0;
    agent.execute = async (): Promise<AgentResult> => {
      calls += 1;
      throw new Error('malformed safety input must not dispatch');
    };
    try {
      const result = await agentRegistry.executeAgent({
        agentType: 'product',
        action: 'build an educational planner',
        input: { productObjective: 'Build an education tool', constraints: [{ description: 'gambling' }] },
      });
      assert.equal(calls, 0);
      assert.equal(result.success, false);
      assert.equal(result.error, 'HALAL_REVIEW_REQUIRED');
    } finally {
      agent.execute = originalExecute;
    }
  });


  it('holds a HALAL linked record when persisted fields require review and overrides are omitted', async () => {
    const agent = agentRegistry.getAgent('research');
    assert.ok(agent);
    const originalExecute = agent.execute;
    const { db } = await import('@/lib/db');
    const originalLookup = db.opportunity.findUnique;
    let calls = 0;
    (db.opportunity as unknown as { findUnique: typeof db.opportunity.findUnique }).findUnique = (async () => ({
      id: 'opp-persisted-review',
      title: 'Interest-based financing platform',
      problemSolved: 'Financing services',
      category: 'finance',
      businessModel: 'interest-based lending',
      monetizationMethod: 'interest',
      halalStatus: 'HALAL',
    })) as unknown as typeof db.opportunity.findUnique;
    agent.execute = async (): Promise<AgentResult> => {
      calls += 1;
      throw new Error('persisted review-required fields must prevent dispatch');
    };
    try {
      for (const input of [
        { researchObjective: 'Research an educational planner' },
        { researchObjective: 'Research an educational planner', marketCategory: '   ', businessModel: '', monetizationPreference: ' ' },
      ]) {
        const result = await agentRegistry.executeAgent({
          agentType: 'research',
          action: 'run research',
          opportunityId: 'opp-persisted-review',
          input,
        });
        assert.equal(result.success, false);
        assert.equal(result.error, 'HALAL_REVIEW_REQUIRED');
      }
      assert.equal(calls, 0);
    } finally {
      agent.execute = originalExecute;
      db.opportunity.findUnique = originalLookup;
    }
  });

  it('permits clean input to reach the agent boundary', async () => {
    const agent = agentRegistry.getAgent('research');
    assert.ok(agent);
    const originalExecute = agent.execute.bind(agent);
    let calls = 0;
    agent.execute = async (): Promise<AgentResult> => {
      calls += 1;
      return {
        success: true,
        output: {},
        reasoning: 'deterministic test seam',
        evidenceType: 'AI_INFERENCE',
        executionTime: 0,
      };
    };
    try {
      const result = await agentRegistry.executeAgent({
        agentType: 'research',
        action: 'run research',
        input: { researchObjective: 'Research demand for educational planners' },
      });
      assert.equal(calls, 1);
      assert.equal(result.success, true);
    } finally {
      agent.execute = originalExecute;
    }
  });
});
