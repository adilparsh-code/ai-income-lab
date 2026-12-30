import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateHalalExecution } from '../../halal-execution-gate';

const halalOpportunity = {
  id: 'opp-1',
  title: 'Digital learning planner',
  problemSolved: 'Help teachers plan lessons',
  category: 'Digital Products',
  businessModel: 'Direct Sales',
  monetizationMethod: 'ONE_TIME_PURCHASE',
  halalStatus: 'HALAL',
};

describe('central halal execution gate', () => {
  it('permits a clean objective with an explicitly HALAL linked opportunity', async () => {
    const result = await evaluateHalalExecution({
      objective: 'Build an educational planner',
      opportunityId: 'opp-1',
      lookupOpportunity: async () => halalOpportunity,
    });
    assert.equal(result.allowed, true);
    assert.equal(result.status, 'HALAL');
  });

  it('blocks NOT_ALLOWED opportunity before any downstream dispatch', async () => {
    let lookupCalls = 0;
    const result = await evaluateHalalExecution({
      objective: 'research this',
      opportunityId: 'opp-blocked',
      lookupOpportunity: async () => {
        lookupCalls += 1;
        return { ...halalOpportunity, id: 'opp-blocked', halalStatus: 'NOT_ALLOWED' };
      },
    });
    assert.equal(result.allowed, false);
    assert.equal(result.status, 'NOT_ALLOWED');
    assert.equal(lookupCalls, 1);
  });

  it('holds REVIEW_REQUIRED opportunity before any downstream dispatch', async () => {
    const result = await evaluateHalalExecution({
      objective: 'research this',
      opportunityId: 'opp-review',
      lookupOpportunity: async () => ({ ...halalOpportunity, id: 'opp-review', halalStatus: 'REVIEW_REQUIRED' }),
    });
    assert.equal(result.allowed, false);
    assert.equal(result.status, 'REVIEW_REQUIRED');
  });

  it('fails closed when linked opportunity lookup throws', async () => {
    const result = await evaluateHalalExecution({
      objective: 'research this',
      opportunityId: 'opp-unavailable',
      lookupOpportunity: async () => { throw new Error('db unavailable'); },
    });
    assert.equal(result.allowed, false);
    assert.equal(result.status, 'REVIEW_REQUIRED');
  });

  it('holds a missing or unknown-status opportunity for human review', async () => {
    const missing = await evaluateHalalExecution({
      objective: 'research this',
      opportunityId: 'missing',
      lookupOpportunity: async () => null,
    });
    assert.equal(missing.allowed, false);
    assert.equal(missing.status, 'REVIEW_REQUIRED');

    const unknown = await evaluateHalalExecution({
      objective: 'research this',
      opportunityId: 'pending',
      lookupOpportunity: async () => ({ ...halalOpportunity, halalStatus: 'PENDING' }),
    });
    assert.equal(unknown.allowed, false);
    assert.equal(unknown.status, 'REVIEW_REQUIRED');
  });

  it('blocks prohibited free text and holds ambiguous free text', async () => {
    const prohibited = await evaluateHalalExecution({ objective: 'Create a casino betting platform' });
    assert.equal(prohibited.allowed, false);
    assert.equal(prohibited.status, 'NOT_ALLOWED');

    const ambiguous = await evaluateHalalExecution({ objective: 'Evaluate conventional finance products' });
    assert.equal(ambiguous.allowed, false);
    assert.equal(ambiguous.status, 'REVIEW_REQUIRED');
  });
});
