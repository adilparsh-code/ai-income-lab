import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { db } from '@/lib/db';
import { agentRegistry } from '@/lib/agents/agent-registry';
import { runPipeline } from '../orchestrator';

describe('Ruflo orchestrator linked-opportunity halal gate', () => {
  it('holds an unknown persisted halal verdict before executing any pipeline stage', async () => {
    const original = {
      opportunityFindUnique: db.opportunity.findUnique,
      experimentFindMany: db.experiment.findMany,
      productFindMany: db.product.findMany,
      revenueFindMany: db.revenue.findMany,
      agentLogFindFirst: db.agentLog.findFirst,
      pipelineRunCreate: db.pipelineRun.create,
      executeAgent: agentRegistry.executeAgent,
    };
    const opportunity = {
      id: 'opp-unknown-verdict',
      title: 'Educational planner',
      problemSolved: 'Organize study schedules',
      category: 'education',
      status: 'NEW',
      halalStatus: 'PENDING',
      businessModel: 'Direct Sales',
      monetizationMethod: 'ONE_TIME_PURCHASE',
      overallScore: 70,
    };
    let agentCalls = 0;

    db.opportunity.findUnique = (async () => opportunity) as unknown as typeof db.opportunity.findUnique;
    db.experiment.findMany = (async () => []) as unknown as typeof db.experiment.findMany;
    db.product.findMany = (async () => []) as unknown as typeof db.product.findMany;
    db.revenue.findMany = (async () => []) as unknown as typeof db.revenue.findMany;
    db.agentLog.findFirst = (async () => null) as unknown as typeof db.agentLog.findFirst;
    db.pipelineRun.create = (async () => ({ id: 'pipeline-run-test' })) as unknown as typeof db.pipelineRun.create;
    agentRegistry.executeAgent = (async () => {
      agentCalls += 1;
      throw new Error('unknown halal verdict must not dispatch');
    }) as typeof agentRegistry.executeAgent;

    try {
      const result = await runPipeline({
        opportunityId: opportunity.id,
        objective: 'Research demand for an educational planner',
      });
      assert.equal(result.status, 'HUMAN_REVIEW');
      assert.equal(result.humanReviewRequired, true);
      assert.equal(result.steps.length, 0);
      assert.equal(agentCalls, 0);
      assert.match(result.reasoning, /no recognized halal verdict/i);
    } finally {
      db.opportunity.findUnique = original.opportunityFindUnique;
      db.experiment.findMany = original.experimentFindMany;
      db.product.findMany = original.productFindMany;
      db.revenue.findMany = original.revenueFindMany;
      db.agentLog.findFirst = original.agentLogFindFirst;
      db.pipelineRun.create = original.pipelineRunCreate;
      agentRegistry.executeAgent = original.executeAgent;
    }
  });
});
