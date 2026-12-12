import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractHalalSafetyText } from '@/lib/halal-safety-text';

describe('extractHalalSafetyText', () => {
  it('includes explicitly supported arrays and product context', () => {
    const text=extractHalalSafetyText({
      productObjective:'Create a study app',
      constraints:['No gambling', 'Use ethical payment methods'],
      validationConstraints:['Avoid interest-based lending'],
      keyAssumptions:['Users prefer free access'],
      targetAudience:'Secondary school students',
      unknownNested:{note:'casino'},
    });
    assert.match(text,/constraints: No gambling/);
    assert.match(text,/validationConstraints: Avoid interest-based lending/);
    assert.match(text,/keyAssumptions: Users prefer free access/);
    assert.match(text,/targetAudience: Secondary school students/);
    assert.doesNotMatch(text,/unknownNested|unknownNested|casino/);
  });

  it('ignores non-string entries and bounds array and text sizes', () => {
    const text=extractHalalSafetyText({
      constraints:[1,null,{value:'casino'},'A'.repeat(3000),...Array(25).fill('safe')],
      random:'B'.repeat(3000),
    });
    assert.ok(text.length<=12_000);
    assert.ok(!text.includes('casino'));
    assert.ok(!text.includes('[object Object]'));
  });

  it('returns an empty string for malformed or non-record inputs', () => {
    assert.equal(extractHalalSafetyText(null),'');
    assert.equal(extractHalalSafetyText([]),'');
    assert.equal(extractHalalSafetyText('casino'),'');
  });
});
