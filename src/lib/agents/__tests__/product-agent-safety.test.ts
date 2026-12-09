import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { screenForHalalCompliance } from '@/lib/halal-filter';
import { extractHalalSafetyText } from '@/lib/halal-safety-text';

describe('ProductAgent safety context before generation', () => {
  it('classifies prohibited product constraints before prompt/provider generation', () => {
    const context = extractHalalSafetyText({
      productObjective: 'Build a study planner',
      customerProblem: 'Students need help planning revision',
      constraints: ['Add casino betting integrations'],
      targetAudience: 'Secondary students',
    });
    const result = screenForHalalCompliance(context, context, 'Digital Products', 'Direct Sales', 'ONE_TIME_PURCHASE');
    assert.equal(result.status, 'NOT_ALLOWED');
    assert.ok(result.flaggedKeywords.includes('casino'));
    assert.ok(result.flaggedKeywords.includes('betting'));
  });

  it('keeps clean product array context clear for automated screening', () => {
    const context = extractHalalSafetyText({
      productObjective: 'Build a study planner',
      constraints: ['Keep the experience focused on study planning', 'Use transparent one-time pricing'],
      targetAudience: 'Secondary students',
      preferredPlatform: 'Web',
    });
    const result = screenForHalalCompliance(context, context, 'Digital Products', 'Direct Sales', 'ONE_TIME_PURCHASE');
    assert.equal(result.status, 'HALAL');
  });
});
