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
    assert.equal(screenAgentPayload({ constraints: ['interest-based finance'] }).status, 'REVIEW_REQUIRED');
  });

  it('does not hide prohibited content behind clean scalar values', () => {
    assert.equal(screenAgentPayload({ productObjective: 'Build an educational tool', constraints: ['gambling'] }).status, 'NOT_ALLOWED');
  });

  it('accepts clean string-array input', () => {
    assert.equal(screenAgentPayload({ constraints: ['keep costs low'], halalRequirements: ['human review'] }).status, 'HALAL');
  });

  it('does not stringify arbitrary nested objects outside the allowlist', () => {
    assert.equal(screenAgentPayload({ metadata: { description: prohibited } }).status, 'HALAL');
  });

  it('holds malformed non-string entries before dispatch', () => {
    for (const malformed of [1, null, { description: prohibited }, false]) {
      assert.equal(
        screenAgentPayload({ productObjective: 'Build an education tool', constraints: [malformed] }).status,
        'REVIEW_REQUIRED',
      );
    }
  });

  it('holds a non-array value supplied for an allowlisted array field', () => {
    assert.equal(screenAgentPayload({ constraints: 'gambling casino' }).status, 'REVIEW_REQUIRED');
  });

  it('fails closed for explicit null array fields and category aliases', () => {
    assert.equal(screenAgentPayload({ constraints: null as never }).status, 'REVIEW_REQUIRED');
    assert.equal(screenAgentPayload({ category: 'finance' }).status, 'REVIEW_REQUIRED');
    assert.equal(screenAgentPayload({ category: 'investment' }).status, 'REVIEW_REQUIRED');
  });

  it('fails closed when a value exceeds the per-value inspection budget', () => {
    assert.equal(screenAgentPayload({ constraints: ['x'.repeat(2_001)] }).status, 'REVIEW_REQUIRED');
  });

  it('fails closed when aggregate characters exceed 12,000', () => {
    const seven = Array.from({ length: 7 }, () => 'x'.repeat(2_000));
    assert.equal(screenAgentPayload({ constraints: seven }).status, 'REVIEW_REQUIRED');
  });

  it('accepts the exact aggregate boundary of six 2,000-character values', () => {
    const six = Array.from({ length: 6 }, () => 'x'.repeat(2_000));
    assert.equal(screenAgentPayload({ constraints: six }).status, 'HALAL');
  });

  it('fails closed when the number of values exceeds the maximum', () => {
    assert.equal(screenAgentPayload({ constraints: Array.from({ length: 41 }, () => 'clean') }).status, 'REVIEW_REQUIRED');
  });

  it('screens research geography and marketCategory before provider dispatch', () => {
    assert.equal(screenAgentPayload({ researchObjective: 'Find educational demand', geography: 'gambling' }).status, 'NOT_ALLOWED');
    assert.equal(screenAgentPayload({ researchObjective: 'Find educational demand', marketCategory: 'interest-based finance' }).status, 'REVIEW_REQUIRED');
  });

  it('holds oversized research geography and marketCategory values', () => {
    assert.equal(screenAgentPayload({ geography: 'x'.repeat(2_001) }).status, 'REVIEW_REQUIRED');
    assert.equal(screenAgentPayload({ marketCategory: 'x'.repeat(2_001) }).status, 'REVIEW_REQUIRED');
  });

  it('uses category as the category-filter fallback when marketCategory is absent', () => {
    assert.equal(screenAgentPayload({ category: 'finance' }).status, 'REVIEW_REQUIRED');
    assert.equal(screenAgentPayload({ category: 'investment' }).status, 'REVIEW_REQUIRED');
    assert.equal(screenAgentPayload({ category: 'gambling' }).status, 'NOT_ALLOWED');
  });

  it('preserves marketCategory as the category checked by the halal filter', () => {
    assert.equal(screenAgentPayload({ researchObjective: 'Find educational demand', marketCategory: 'finance' }).status, 'REVIEW_REQUIRED');
    assert.equal(screenAgentPayload({ researchObjective: 'Find educational demand', marketCategory: 'investment' }).status, 'REVIEW_REQUIRED');
    assert.equal(screenAgentPayload({ researchObjective: 'Find educational demand', marketCategory: 'gambling' }).status, 'NOT_ALLOWED');
    assert.equal(screenAgentPayload({ researchObjective: 'Find educational demand', marketCategory: 'education' }).status, 'HALAL');
  });

  it('screens both category aliases independently so a benign alias cannot mask risk', () => {
    assert.equal(screenAgentPayload({ marketCategory: 'education', category: 'finance' }).status, 'REVIEW_REQUIRED');
    assert.equal(screenAgentPayload({ marketCategory: 'education', category: 'gambling' }).status, 'NOT_ALLOWED');
    assert.equal(screenAgentPayload({ marketCategory: 'gambling', category: 'education' }).status, 'NOT_ALLOWED');
    assert.equal(screenAgentPayload({ marketCategory: 'finance', category: 'gambling' }).status, 'NOT_ALLOWED');
  });

  it('screens the action field before provider dispatch', () => {
    assert.equal(
      screenAgentRequest({ agentType: 'product', action: prohibited, input: {} }).status,
      'NOT_ALLOWED',
    );
  });

  it('holds malformed request envelopes', () => {
    assert.equal(screenAgentRequest({ agentType: 'research', action: 'go', input: null } as never).status, 'REVIEW_REQUIRED');
  });
});
