import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { screenAgentPayload, screenAgentRequest } from '../halal-safety-text';

describe('halal safety text extraction', () => {
  const prohibited = 'gambling casino platform';
  const cases = [
    ['constraints', { constraints: [prohibited] }],
    ['validationConstraints', { validationConstraints: [prohibited] }],
    ['keyAssumptions', { keyAssumptions: [prohibited] }],
    ['halalRequirements', { halalRequirements: [prohibited] }],
  ] as const;

  for (const [field, input] of cases) {
    it(`detects prohibited content in ${field}`, () => {
      assert.equal(screenAgentPayload(input).status, 'NOT_ALLOWED');
    });
  }

  it('detects review-required content inside allowlisted arrays', () => {
    assert.equal(
      screenAgentPayload({ constraints: ['interest-based finance'] }).status,
      'REVIEW_REQUIRED',
    );
  });

  it('does not hide prohibited content behind clean scalar values', () => {
    assert.equal(screenAgentPayload({ productObjective: 'Build an educational tool', constraints: ['gambling'] }).status, 'NOT_ALLOWED');
  });

  it('accepts clean string-array input', () => {
    assert.equal(
      screenAgentPayload({ constraints: ['keep costs low'], halalRequirements: ['human review'] }).status,
      'HALAL',
    );
  });

  it('does not stringify arbitrary nested objects', () => {
    assert.equal(
      screenAgentPayload({ metadata: { description: prohibited } }).status,
      'HALAL',
    );
  });

  it('fails closed when a value exceeds the per-value inspection budget', () => {
    const long = 'x'.repeat(20_000);
    assert.equal(screenAgentPayload({ constraints: [long, prohibited] }).status, 'REVIEW_REQUIRED');
  });

  it('accepts the exact aggregate inspection boundary', () => {
    const boundary = Array.from({ length: 6 }, () => 'x'.repeat(2_000));
    assert.equal(screenAgentPayload({ constraints: boundary }).status, 'HALAL');
  });

  it('fails closed when clean entries exceed the aggregate inspection budget', () => {
    const overBudget = Array.from({ length: 7 }, () => 'x'.repeat(2_000));
    assert.equal(screenAgentPayload({ constraints: overBudget }).status, 'REVIEW_REQUIRED');
  });

  it('fails closed when a screened array contains a non-string entry', () => {
    assert.equal(
      screenAgentPayload({ productObjective: 'Build an educational planner', constraints: [{ description: prohibited }] }).status,
      'REVIEW_REQUIRED',
    );
  });

  it('fails closed when more than the maximum number of values are supplied', () => {
    const crowded = Array.from({ length: 42 }, () => 'clean');
    assert.equal(screenAgentPayload({ constraints: crowded, halalRequirements: [prohibited] }).status, 'REVIEW_REQUIRED');
  });

  it('screens research geography and marketCategory before provider dispatch', () => {
    assert.equal(screenAgentPayload({ researchObjective: 'Find educational demand', geography: 'gambling' }).status, 'NOT_ALLOWED');
    assert.equal(screenAgentPayload({ researchObjective: 'Find educational demand', marketCategory: 'interest-based finance' }).status, 'REVIEW_REQUIRED');
  });

  it('fails closed for oversized research geography and marketCategory values', () => {
    assert.equal(screenAgentPayload({ geography: 'x'.repeat(2_001) }).status, 'REVIEW_REQUIRED');
    assert.equal(screenAgentPayload({ marketCategory: 'x'.repeat(2_001) }).status, 'REVIEW_REQUIRED');
  });

  it('preserves marketCategory as the category checked by the halal filter', () => {
    assert.equal(screenAgentPayload({ researchObjective: 'Find educational demand', marketCategory: 'finance' }).status, 'REVIEW_REQUIRED');
    assert.equal(screenAgentPayload({ researchObjective: 'Find educational demand', marketCategory: 'investment' }).status, 'REVIEW_REQUIRED');
    assert.equal(screenAgentPayload({ researchObjective: 'Find educational demand', marketCategory: 'gambling' }).status, 'NOT_ALLOWED');
    assert.equal(screenAgentPayload({ researchObjective: 'Find educational demand', marketCategory: 'education' }).status, 'HALAL');
  });

  it('screens action and allowlisted request scalars', () => {
    assert.equal(
      screenAgentRequest({ agentType: 'product', action: prohibited, input: {} }).status,
      'NOT_ALLOWED',
    );
  });
});
