import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateHalalExecution, type OpportunitySafetyRecord } from '../halal-execution-gate';

const reviewedOpportunity: OpportunitySafetyRecord = {
  id: 'opp-reviewed',
  title: 'Educational planner',
  problemSolved: 'Help students organize lessons',
  targetAudience: 'Students',
  category: 'finance',
  businessModel: 'Direct Sales',
  monetizationMethod: 'ONE_TIME_PURCHASE',
  halalStatus: 'HALAL',
};

function evaluate(description = 'Create a student planner') {
  return evaluateHalalExecution({
    objective: 'Build an educational planner',
    description,
    opportunityId: reviewedOpportunity.id,
    lookupOpportunity: async () => reviewedOpportunity,
    lookupClearance: async () => true,
  });
}

describe('halal execution clearance scope', () => {
  it('does not let persisted clearance waive review-required caller context', async () => {
    const result = await evaluate('Compare interest-based finance options');
    assert.equal(result.allowed, false);
    assert.equal(result.status, 'REVIEW_REQUIRED');
  });

  it('still hard-blocks prohibited caller context when persisted evidence needs review', async () => {
    const result = await evaluate('Create gambling betting material');
    assert.equal(result.allowed, false);
    assert.equal(result.status, 'NOT_ALLOWED');
  });

  it('allows a cleared persisted review when caller context is independently clean', async () => {
    const result = await evaluate();
    assert.equal(result.allowed, true);
    assert.equal(result.status, 'HALAL');
  });
});
