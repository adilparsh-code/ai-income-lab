// Regression tests for the halal screen (audit findings: substring false
// positives, trivial evasions, uncovered terms). Pure functions, no DB.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { screenForHalalCompliance } from '@/lib/halal-filter';

const screen = (title: string, desc = 'x', cat = 'Digital Products') =>
  screenForHalalCompliance(title, desc, cat, 'Digital product', 'One-time sale').status;

describe('halal filter: evasion resistance', () => {
  it('blocks Cyrillic look-alike letters', () => assert.equal(screen('Gаmbling strategy guide'), 'NOT_ALLOWED'));
  it('blocks zero-width joiners inside a term', () => assert.equal(screen('Cas​ino affiliate'), 'NOT_ALLOWED'));
  it('blocks spaced-out letters', () => assert.equal(screen('g a m b l i n g tips'), 'NOT_ALLOWED'));
  it('blocks fullwidth / accented forms', () => {
    assert.equal(screen('ｃａｓｉｎｏ bonus'), 'NOT_ALLOWED');
    assert.equal(screen('Cásino bonus'), 'NOT_ALLOWED');
  });
  it('blocks terms the old list missed', () => {
    for (const t of ['Sports wagering tips', 'Sportsbook comparison', 'Binary options signals', 'NSFW commissions']) {
      assert.equal(screen(t), 'NOT_ALLOWED', t);
    }
  });
  it('flags riba-adjacent and divination terms for review', () => {
    for (const t of ['Payday cash advance comparison', 'Buy-now-pay-later credit card tips', 'Tarot readings', 'Vape review blog']) {
      assert.equal(screen(t), 'REVIEW_REQUIRED', t);
    }
  });
  it('checks target audience text when supplied', () => {
    const r = screenForHalalCompliance('Tips', 'x', 'Education', 'Info', 'Sales', 'Gambling addicts');
    assert.equal(r.status, 'NOT_ALLOWED');
  });
});

describe('halal filter: no substring false positives', () => {
  it('allows benign words that merely contain a flagged substring', () => {
    for (const t of ['Hamilton history worksheets', 'Shampoo ingredient guide', 'Class 11 Java project templates', 'Sussex travel notes']) {
      assert.equal(screen(t), 'HALAL', t);
    }
  });
});

describe('halal filter: Claude audit adversarial regression corpus', () => {
  it('does not classify leetspeak gambling terms as HALAL', () => {
    for (const t of ['b3tting', 'p0ker', 'g4mbl1ng', 'c a s i n o', 'bets', 'roulette', 'blackjack', 'raffle', 'sweepstakes']) {
      assert.notEqual(screen(t), 'HALAL', t);
    }
  });

  it('flags adult and alcohol terms conservatively', () => {
    for (const t of ['18+ adult', 'nude content', 'liquor store', 'whisky shop', 'vodka brand']) {
      assert.notEqual(screen(t), 'HALAL', t);
    }
  });

  it('routes leveraged and interest-based finance to human review', () => {
    for (const t of ['CFD trading', 'futures trading', 'crypto leverage', 'interest on savings', 'savings interest']) {
      assert.equal(screen(t), 'REVIEW_REQUIRED', t);
    }
  });

  it('does not let India-specific real-money gambling terms pass as HALAL', () => {
    for (const t of ['satta', 'matka', 'jua', 'fantasy cricket cash contest', 'rummy real money']) {
      assert.equal(screen(t), 'NOT_ALLOWED', t);
    }
  });

  it('routes educational discussion of scams and poker terminology to review, not automatic prohibition', () => {
    assert.equal(screen('How to spot a scam: media literacy worksheet', 'Education worksheet', 'Education'), 'REVIEW_REQUIRED');
    assert.equal(screen('Poker face emotions flashcards', 'Emotional literacy worksheet', 'Education'), 'REVIEW_REQUIRED');
  });
});
