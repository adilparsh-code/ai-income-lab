import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { agentRegistry } from '../agent-registry';
import { halalContentHash } from '@/lib/halal-review';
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

  it('uses persisted opportunity safety fields when linked overrides are blank or omitted', async () => {
    const agent = agentRegistry.getAgent('research');
    assert.ok(agent);
    const originalExecute = agent.execute;
    let calls = 0;
    agent.execute = async (): Promise<AgentResult> => {
      calls += 1;
      return {
        success: true,
        output: {},
        reasoning: 'must not dispatch for persisted review-required category',
        evidenceType: 'AI_INFERENCE',
        executionTime: 0,
      };
    };

    const originalFetch = await import('@/lib/db');
    const db = originalFetch.db;
    const originalFindUnique = db.opportunity.findUnique;
    db.opportunity.findUnique = (async (args: Parameters<typeof db.opportunity.findUnique>[0]) => ({
      id: args?.where?.id ?? 'test-opportunity',
      title: 'Education research opportunity',
      problemSolved: 'Research educational demand',
      category: 'finance',
      businessModel: 'Direct Sales',
      monetizationMethod: 'ONE_TIME_PURCHASE',
      halalStatus: 'HALAL',
    })) as unknown as typeof db.opportunity.findUnique;

    try {
      const result = await agentRegistry.executeAgent({
        agentType: 'research',
        action: 'Research educational demand',
        opportunityId: 'test-opportunity',
        input: {
          researchObjective: 'Research educational demand',
          marketCategory: '   ',
          businessModel: '',
          monetizationPreference: ' ',
        },
      });
      assert.equal(calls, 0);
      assert.equal(result.success, false);
      assert.equal(result.error, 'HALAL_REVIEW_REQUIRED');
    } finally {
      db.opportunity.findUnique = originalFindUnique;
      agent.execute = originalExecute;
    }
  });


  it('does not allow benign caller overrides to hide individual persisted opportunity risks', async () => {
    const agent = agentRegistry.getAgent('research');
    assert.ok(agent);
    const originalExecute = agent.execute;
    let calls = 0;
    agent.execute = async (): Promise<AgentResult> => {
      calls += 1;
      return { success: true, output: {}, reasoning: 'must not dispatch', evidenceType: 'AI_INFERENCE', executionTime: 0 };
    };

    const { db } = await import('@/lib/db');
    const originalFindUnique = db.opportunity.findUnique;
    let persistedRisk: { targetAudience?: string; businessModel: string; monetizationMethod: string } = {
      businessModel: 'Direct Sales',
      monetizationMethod: 'ONE_TIME_PURCHASE',
    };
    db.opportunity.findUnique = (async (args: Parameters<typeof db.opportunity.findUnique>[0]) => ({
      id: args?.where?.id ?? 'test-opportunity',
      title: 'Education opportunity',
      problemSolved: 'Research educational demand',
      targetAudience: persistedRisk.targetAudience ?? 'Students',
      category: 'education',
      businessModel: persistedRisk.businessModel,
      monetizationMethod: persistedRisk.monetizationMethod,
      halalStatus: 'HALAL',
    })) as unknown as typeof db.opportunity.findUnique;

    try {
      const cases = [
        { targetAudience: undefined, businessModel: 'interest-based lending', monetizationMethod: 'ONE_TIME_PURCHASE' },
        { targetAudience: undefined, businessModel: 'Direct Sales', monetizationMethod: 'interest-based lending' },
        { targetAudience: 'adult entertainment consumers', businessModel: 'Direct Sales', monetizationMethod: 'ONE_TIME_PURCHASE' },
      ];
      for (const risk of cases) {
        persistedRisk = risk;
        const result = await agentRegistry.executeAgent({
          agentType: 'research',
          action: 'Research educational demand',
          opportunityId: 'test-opportunity-benign-override',
          input: {
            researchObjective: 'Research educational demand',
            marketCategory: 'education',
            category: 'education',
            targetAudience: 'students',
            businessModel: 'Direct Sales',
            monetizationPreference: 'ONE_TIME_PURCHASE',
          },
        });
        assert.equal(calls, 0);
        assert.equal(result.success, false);
        assert.equal(result.error, 'HALAL_REVIEW_REQUIRED');
      }
    } finally {
      db.opportunity.findUnique = originalFindUnique;
      agent.execute = originalExecute;
    }
  });

  it('restores the opportunity lookup mock even when the linked gate throws', async () => {
    const agent = agentRegistry.getAgent('research');
    assert.ok(agent);
    const originalExecute = agent.execute;
    let calls = 0;
    agent.execute = async (): Promise<AgentResult> => {
      calls += 1;
      return { success: true, output: {}, reasoning: 'must not dispatch', evidenceType: 'AI_INFERENCE', executionTime: 0 };
    };
    const { db } = await import('@/lib/db');
    const originalFindUnique = db.opportunity.findUnique;
    db.opportunity.findUnique = (async () => {
      throw new Error('simulated database failure');
    }) as unknown as typeof db.opportunity.findUnique;

    try {
      const result = await agentRegistry.executeAgent({
        agentType: 'research',
        action: 'Research educational demand',
        opportunityId: 'test-opportunity-error',
        input: { researchObjective: 'Research educational demand' },
      });
      assert.equal(calls, 0);
      assert.equal(result.success, false);
      assert.equal(result.error, 'HALAL_REVIEW_REQUIRED');
    } finally {
      db.opportunity.findUnique = originalFindUnique;
      agent.execute = originalExecute;
    }
  });

  it('requires an exact-content audited clearance before allowing persisted review-required fields', async () => {
    const agent = agentRegistry.getAgent('research');
    assert.ok(agent);
    const originalExecute = agent.execute;
    let calls = 0;
    agent.execute = async (): Promise<AgentResult> => {
      calls += 1;
      return { success: true, output: {}, reasoning: 'must remain held without clearance', evidenceType: 'AI_INFERENCE', executionTime: 0 };
    };

    const { db } = await import('@/lib/db');
    const originalFindUnique = db.opportunity.findUnique;
    const originalClearanceFindFirst = db.halalReview.findFirst;
    const opportunity = {
      id: 'uncleared-opportunity',
      title: 'Education research opportunity',
      problemSolved: 'Research educational demand',
      targetAudience: 'Students',
      category: 'education',
      businessModel: 'interest-based lending',
      monetizationMethod: 'ONE_TIME_PURCHASE',
      halalStatus: 'HALAL',
    };
    db.opportunity.findUnique = (async () => opportunity) as unknown as typeof db.opportunity.findUnique;
    db.halalReview.findFirst = (async () => null) as unknown as typeof db.halalReview.findFirst;

    try {
      const result = await agentRegistry.executeAgent({
        agentType: 'research',
        action: 'Research educational demand',
        opportunityId: opportunity.id,
        input: { researchObjective: 'Research educational demand', marketCategory: 'education' },
      });
      assert.equal(calls, 0);
      assert.equal(result.success, false);
      assert.equal(result.error, 'HALAL_REVIEW_REQUIRED');
    } finally {
      db.opportunity.findUnique = originalFindUnique;
      db.halalReview.findFirst = originalClearanceFindFirst;
      agent.execute = originalExecute;
    }
  });

  it('honors an audited clearance only for the exact persisted opportunity content', async () => {
    const agent = agentRegistry.getAgent('research');
    assert.ok(agent);
    const originalExecute = agent.execute;
    let calls = 0;
    agent.execute = async (): Promise<AgentResult> => {
      calls += 1;
      return { success: true, output: {}, reasoning: 'exact content was cleared', evidenceType: 'AI_INFERENCE', executionTime: 0 };
    };

    const { db } = await import('@/lib/db');
    const originalFindUnique = db.opportunity.findUnique;
    const originalClearanceFindFirst = db.halalReview.findFirst;
    const opportunity = {
      id: 'cleared-opportunity',
      title: 'Education research opportunity',
      problemSolved: 'Research educational demand',
      targetAudience: 'Students',
      category: 'education',
      businessModel: 'interest-based lending',
      monetizationMethod: 'ONE_TIME_PURCHASE',
      halalStatus: 'HALAL',
    };
    const expectedHash = halalContentHash(opportunity);
    let queriedHash = '';
    db.opportunity.findUnique = (async () => opportunity) as unknown as typeof db.opportunity.findUnique;
    db.halalReview.findFirst = (async (args: Parameters<typeof db.halalReview.findFirst>[0]) => {
      const candidateHash = args?.where?.contentHash;
      queriedHash = typeof candidateHash === 'string' ? candidateHash : '';
      return queriedHash === expectedHash ? { id: 'audited-review' } : null;
    }) as unknown as typeof db.halalReview.findFirst;

    try {
      const result = await agentRegistry.executeAgent({
        agentType: 'research',
        action: 'Research educational demand',
        opportunityId: opportunity.id,
        input: {
          researchObjective: 'Research educational demand',
          marketCategory: 'education',
          businessModel: 'Direct Sales',
          monetizationPreference: 'ONE_TIME_PURCHASE',
        },
      });
      assert.equal(queriedHash, expectedHash);
      assert.equal(calls, 1);
      assert.equal(result.success, true);
    } finally {
      db.opportunity.findUnique = originalFindUnique;
      db.halalReview.findFirst = originalClearanceFindFirst;
      agent.execute = originalExecute;
    }
  });

  it('does not let an audited persisted clearance hide risk in caller overrides', async () => {
    const agent = agentRegistry.getAgent('research');
    assert.ok(agent);
    const originalExecute = agent.execute;
    let calls = 0;
    agent.execute = async (): Promise<AgentResult> => {
      calls += 1;
      return { success: true, output: {}, reasoning: 'caller override must remain screened', evidenceType: 'AI_INFERENCE', executionTime: 0 };
    };

    const { db } = await import('@/lib/db');
    const originalFindUnique = db.opportunity.findUnique;
    const originalClearanceFindFirst = db.halalReview.findFirst;
    const opportunity = {
      id: 'cleared-opportunity-override',
      title: 'Education research opportunity',
      problemSolved: 'Research educational demand',
      targetAudience: 'Students',
      category: 'education',
      businessModel: 'interest-based lending',
      monetizationMethod: 'ONE_TIME_PURCHASE',
      halalStatus: 'HALAL',
    };
    db.opportunity.findUnique = (async () => opportunity) as unknown as typeof db.opportunity.findUnique;
    db.halalReview.findFirst = (async () => ({ id: 'audited-review' })) as unknown as typeof db.halalReview.findFirst;

    try {
      const result = await agentRegistry.executeAgent({
        agentType: 'research',
        action: 'Research educational demand',
        opportunityId: opportunity.id,
        input: {
          researchObjective: 'Research educational demand',
          marketCategory: 'education',
          businessModel: 'interest-based lending',
          monetizationPreference: 'ONE_TIME_PURCHASE',
        },
      });
      assert.equal(calls, 0);
      assert.equal(result.success, false);
      assert.equal(result.error, 'HALAL_REVIEW_REQUIRED');
    } finally {
      db.opportunity.findUnique = originalFindUnique;
      db.halalReview.findFirst = originalClearanceFindFirst;
      agent.execute = originalExecute;
    }
  });

  it('fails closed when exact-content clearance cannot be verified', async () => {
    const agent = agentRegistry.getAgent('research');
    assert.ok(agent);
    const originalExecute = agent.execute;
    let calls = 0;
    agent.execute = async (): Promise<AgentResult> => {
      calls += 1;
      return { success: true, output: {}, reasoning: 'must not dispatch', evidenceType: 'AI_INFERENCE', executionTime: 0 };
    };

    const { db } = await import('@/lib/db');
    const originalFindUnique = db.opportunity.findUnique;
    const originalClearanceFindFirst = db.halalReview.findFirst;
    db.opportunity.findUnique = (async () => ({
      id: 'clearance-lookup-failure',
      title: 'Education research opportunity',
      problemSolved: 'Research educational demand',
      targetAudience: 'Students',
      category: 'education',
      businessModel: 'interest-based lending',
      monetizationMethod: 'ONE_TIME_PURCHASE',
      halalStatus: 'HALAL',
    })) as unknown as typeof db.opportunity.findUnique;
    db.halalReview.findFirst = (async () => {
      throw new Error('simulated clearance lookup failure');
    }) as unknown as typeof db.halalReview.findFirst;

    try {
      const result = await agentRegistry.executeAgent({
        agentType: 'research',
        action: 'Research educational demand',
        opportunityId: 'clearance-lookup-failure',
        input: { researchObjective: 'Research educational demand', marketCategory: 'education' },
      });
      assert.equal(calls, 0);
      assert.equal(result.success, false);
      assert.equal(result.error, 'HALAL_REVIEW_REQUIRED');
      assert.equal(result.safetyCheckUnavailable, true);
    } finally {
      db.opportunity.findUnique = originalFindUnique;
      db.halalReview.findFirst = originalClearanceFindFirst;
      agent.execute = originalExecute;
    }
  });

  it('fails closed when the linked opportunity gate unexpectedly rejects', async () => {
    const agent = agentRegistry.getAgent('research');
    assert.ok(agent);
    const originalExecute = agent.execute;
    let calls = 0;
    agent.execute = async (): Promise<AgentResult> => {
      calls += 1;
      return { success: true, output: {}, reasoning: 'must not dispatch', evidenceType: 'AI_INFERENCE', executionTime: 0 };
    };

    const gateModule = await import('@/lib/halal-execution-gate');
    const originalEvaluate = gateModule.evaluateHalalExecution;
    (gateModule as unknown as { evaluateHalalExecution: typeof originalEvaluate }).evaluateHalalExecution = async () => {
      throw new Error('unexpected safety gate failure');
    };

    try {
      const result = await agentRegistry.executeAgent({
        agentType: 'research',
        action: 'Research educational demand',
        opportunityId: 'gate-rejection-failure',
        input: { researchObjective: 'Research educational demand' },
      });
      assert.equal(calls, 0);
      assert.equal(result.success, false);
      assert.equal(result.error, 'HALAL_REVIEW_REQUIRED');
      assert.equal(result.safetyCheckUnavailable, true);
    } finally {
      (gateModule as unknown as { evaluateHalalExecution: typeof originalEvaluate }).evaluateHalalExecution = originalEvaluate;
      agent.execute = originalExecute;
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
