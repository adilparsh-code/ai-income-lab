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

  it('permits clean input to reach the agent boundary', async () => {
    const agent = agentRegistry.getAgent('research');
    assert.ok(agent);
    const originalExecute = agent.execute;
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

  const linkedOpportunity = {
    id: 'opp-linked',
    title: 'Educational planner',
    problemSolved: 'Organize study schedules',
    category: 'education',
    businessModel: 'Direct Sales',
    monetizationMethod: 'ONE_TIME_PURCHASE',
  };

  for (const status of ['NOT_ALLOWED', 'REVIEW_REQUIRED', 'UNRECOGNIZED'] as const) {
    it(`holds linked opportunity ${status} before internal agent dispatch`, async () => {
      const { db } = await import('@/lib/db');
      const agent = agentRegistry.getAgent('research');
      assert.ok(agent);
      const originalLookup = db.opportunity.findUnique;
      const originalExecute = agent.execute;
      let lookups = 0;
      let calls = 0;
      db.opportunity.findUnique = (async () => {
        lookups += 1;
        return { ...linkedOpportunity, halalStatus: status };
      }) as unknown as typeof db.opportunity.findUnique;
      agent.execute = async (): Promise<AgentResult> => {
        calls += 1;
        throw new Error('linked blocked/review opportunity must not dispatch');
      };
      try {
        const result = await agentRegistry.executeAgent({
          agentType: 'research',
          action: 'run research',
          opportunityId: 'opp-linked',
          input: { researchObjective: 'Research educational planner demand' },
        });
        assert.equal(lookups, 1);
        assert.equal(calls, 0);
        assert.equal(result.success, false);
        assert.equal(
          result.error,
          status === 'NOT_ALLOWED' ? 'HALAL_NOT_ALLOWED' : 'HALAL_REVIEW_REQUIRED',
        );
      } finally {
        db.opportunity.findUnique = originalLookup;
        agent.execute = originalExecute;
      }
    });
  }

  it('checks nested input.opportunityId at the final registry boundary', async () => {
    const { db } = await import('@/lib/db');
    const agent = agentRegistry.getAgent('research');
    assert.ok(agent);
    const originalLookup = db.opportunity.findUnique;
    const originalExecute = agent.execute;
    let lookups = 0;
    let calls = 0;
    db.opportunity.findUnique = (async () => {
      lookups += 1;
      return { ...linkedOpportunity, halalStatus: 'REVIEW_REQUIRED' };
    }) as unknown as typeof db.opportunity.findUnique;
    agent.execute = async (): Promise<AgentResult> => {
      calls += 1;
      throw new Error('nested linked review must not dispatch');
    };
    try {
      const result = await agentRegistry.executeAgent({
        agentType: 'research',
        action: 'run research',
        input: { opportunityId: 'opp-linked', researchObjective: 'Research educational planner demand' },
      });
      assert.equal(lookups, 1);
      assert.equal(calls, 0);
      assert.equal(result.error, 'HALAL_REVIEW_REQUIRED');
    } finally {
      db.opportunity.findUnique = originalLookup;
      agent.execute = originalExecute;
    }
  });

  it('fails closed when the linked opportunity lookup throws', async () => {
    const { db } = await import('@/lib/db');
    const agent = agentRegistry.getAgent('research');
    assert.ok(agent);
    const originalLookup = db.opportunity.findUnique;
    const originalExecute = agent.execute;
    let calls = 0;
    db.opportunity.findUnique = (async () => {
      throw new Error('database unavailable');
    }) as unknown as typeof db.opportunity.findUnique;
    agent.execute = async (): Promise<AgentResult> => {
      calls += 1;
      throw new Error('lookup failure must not dispatch');
    };
    try {
      const result = await agentRegistry.executeAgent({
        agentType: 'research',
        action: 'run research',
        opportunityId: 'opp-linked',
        input: { researchObjective: 'Research educational planner demand' },
      });
      assert.equal(calls, 0);
      assert.equal(result.success, false);
      assert.equal(result.error, 'HALAL_REVIEW_REQUIRED');
    } finally {
      db.opportunity.findUnique = originalLookup;
      agent.execute = originalExecute;
    }
  });

  it('refuses conflicting top-level and nested opportunity identifiers', async () => {
    const { db } = await import('@/lib/db');
    const agent = agentRegistry.getAgent('research');
    assert.ok(agent);
    const originalLookup = db.opportunity.findUnique;
    const originalExecute = agent.execute;
    let lookups = 0;
    let calls = 0;
    db.opportunity.findUnique = (async () => {
      lookups += 1;
      return { ...linkedOpportunity, halalStatus: 'HALAL' };
    }) as unknown as typeof db.opportunity.findUnique;
    agent.execute = async (): Promise<AgentResult> => {
      calls += 1;
      throw new Error('conflicting IDs must not dispatch');
    };
    try {
      const result = await agentRegistry.executeAgent({
        agentType: 'research',
        action: 'run research',
        opportunityId: 'opp-one',
        input: { opportunityId: 'opp-two', researchObjective: 'Research educational planner demand' },
      });
      assert.equal(lookups, 0);
      assert.equal(calls, 0);
      assert.equal(result.error, 'HALAL_REVIEW_REQUIRED');
    } finally {
      db.opportunity.findUnique = originalLookup;
      agent.execute = originalExecute;
    }
  });

  it('screens linked request text again at the persisted opportunity gate', async () => {
    const { db } = await import('@/lib/db');
    const agent = agentRegistry.getAgent('research');
    assert.ok(agent);
    const originalLookup = db.opportunity.findUnique;
    const originalExecute = agent.execute;
    let lookups = 0;
    let calls = 0;
    db.opportunity.findUnique = (async () => {
      lookups += 1;
      return {
        ...linkedOpportunity,
        halalStatus: 'HALAL',
        businessModel: 'Direct Sales',
        monetizationMethod: 'ONE_TIME_PURCHASE',
      };
    }) as unknown as typeof db.opportunity.findUnique;
    agent.execute = async (): Promise<AgentResult> => {
      calls += 1;
      throw new Error('linked prohibited payload must not dispatch');
    };
    try {
      // Keep the initial AgentRegistry text screen clean; the linked shared
      // gate must independently inspect this additional request field.
      const result = await agentRegistry.executeAgent({
        agentType: 'research',
        action: 'run research',
        opportunityId: 'opp-linked',
        input: {
          researchObjective: 'Research educational planner demand',
          businessModel: 'Direct Sales',
          monetizationMethod: 'ONE_TIME_PURCHASE',
          extraResearchContext: 'gambling casino platform',
        },
      });
      assert.equal(lookups, 1, 'persisted linked-opportunity lookup must be reached');
      assert.equal(calls, 0, 'linked gate must block before agent/provider dispatch');
      assert.equal(result.success, false);
      assert.equal(result.error, 'HALAL_NOT_ALLOWED');
    } finally {
      db.opportunity.findUnique = originalLookup;
      agent.execute = originalExecute;
    }
  });

  it('allows a persisted HALAL opportunity to reach internal agent dispatch', async () => {
    const { db } = await import('@/lib/db');
    const agent = agentRegistry.getAgent('research');
    assert.ok(agent);
    const originalLookup = db.opportunity.findUnique;
    const originalExecute = agent.execute;
    let lookups = 0;
    let calls = 0;
    db.opportunity.findUnique = (async () => {
      lookups += 1;
      return { ...linkedOpportunity, halalStatus: 'HALAL' };
    }) as unknown as typeof db.opportunity.findUnique;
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
        opportunityId: 'opp-linked',
        input: { researchObjective: 'Research educational planner demand' },
      });
      assert.equal(lookups, 1);
      assert.equal(calls, 1);
      assert.equal(result.success, true);
    } finally {
      db.opportunity.findUnique = originalLookup;
      agent.execute = originalExecute;
    }
  });
});
