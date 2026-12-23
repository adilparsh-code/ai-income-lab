// Phase 5.3 — Factory job execution tests (hermetic via injected DB fakes).

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { executeFactoryJob, mapFactoryOutcomeToStatus, __setFactoryDbForTests, __setApprovalOpsForTests } from '../factory-jobs';
import { productApprovalScope } from '@/lib/security/approvals-core';
import { InMemoryApprovalStore, approvalOpsFor, issueTestToken } from '@/test-utils/approvals';
import type { PublishableProductSpec } from '@/lib/publishing/contract';
import type { FactoryDbSurface, ProductRecord } from '../factory-jobs';

// factory-jobs loads the product through its own module-level db surface. To
// stay hermetic, tests inject a fake DB surface via the exported seam.

const SPEC_JSON = JSON.stringify({
  problem: 'Manual bookkeeping is slow',
  valueProposition: 'Automates bookkeeping cleanly',
  mvpFeatures: [{ name: 'Core export', description: 'One-click export', priority: 'HIGH' }],
  buildPhases: [{ phase: 1, name: 'MVP', tasks: ['core'], expectedOutput: 'CLI', risk: 'low' }],
  distributionChannels: ['seo'],
  monetizationModel: 'ONE_TIME_PURCHASE',
  pricingHypothesis: '$29',
  risks: ['low demand'],
  assumptions: ['search demand exists'],
  evidence: [{ type: 'VERIFIED_DATA', content: 'forum complaints' }],
  evidenceProvenance: 'AI_INFERENCE',
} satisfies Partial<PublishableProductSpec>);

function fakeProduct(overrides: Record<string, unknown> = {}): ProductRecord {
  return {
    id: 'prod-1',
    status: 'VALIDATED',
    name: 'LedgerLite',
    type: 'DIGITAL_PRODUCT',
    targetAudience: 'indie developers',
    notes: SPEC_JSON,
    opportunityId: 'opp-1',
    lifecycleHistory: '[]',
    opportunity: {
      id: 'opp-1',
      title: 'LedgerLite bookkeeping planner',
      problemSolved: 'Manual bookkeeping is slow',
      targetAudience: 'indie developers',
      category: 'education',
      businessModel: 'Direct Sales',
      monetizationMethod: 'ONE_TIME_PURCHASE',
      halalStatus: 'HALAL',
    },
    ...overrides,
  } as ProductRecord;
}

/** Install a hermetic fake DB surface for the duration of a test. */
function withFakeDb(product: ProductRecord | null, revenueRows: unknown[] = []): void {
  __setFactoryDbForTests({
    product: {
      findUnique: async () => product,
      update: async () => ({}),
    },
    revenue: {
      findMany: async () => revenueRows as never,
    },
  } as unknown as FactoryDbSurface);
}

// Every test sets the seam; reset after the suite.
process.on('exit', () => { __setFactoryDbForTests(null); __setApprovalOpsForTests(null); });

// Approvals run through the REAL issue/peek/consume logic over an in-memory store.
const approvalStore = new InMemoryApprovalStore();
__setApprovalOpsForTests(approvalOpsFor(approvalStore) as never);
const PRODUCT_SCOPE = () => productApprovalScope({ id: 'prod-1', status: 'VALIDATED' });

// Default seam for all tests in this file.
withFakeDb(fakeProduct());

describe('factory jobs: input validation and gates', () => {
  it('rejects a missing productId', async () => {
    const outcome = await executeFactoryJob('PRODUCT_TEST', {});
    assert.equal(outcome.status, 'FAILED');
    assert.match(outcome.error ?? '', /productId is required/);
  });

  it('fails as a safety dependency error when the factory-boundary product re-read is unavailable', async () => {
    __setFactoryDbForTests({
      product: {
        async findUnique() { throw new Error('product/opportunity store unavailable'); },
        async update() { return {}; },
      },
      revenue: { async findMany() { return []; } },
    });
    try {
      const outcome = await executeFactoryJob('PRODUCT_TEST', { productId: 'prod-1' });
      assert.equal(outcome.status, 'FAILED');
      assert.match(outcome.error ?? '', /SAFETY_CHECK_UNAVAILABLE/);
    } finally {
      withFakeDb(fakeProduct());
    }
  });

  it('fails when the product does not exist', async () => {
    withFakeDb(null);
    const outcome = await executeFactoryJob('PRODUCT_TEST', { productId: 'ghost' });
    assert.equal(outcome.status, 'FAILED');
    assert.match(outcome.error ?? '', /not found/);
    withFakeDb(fakeProduct());
  });

  it('holds factory actions when the linked verdict is missing or unrecognised', async () => {
    for (const opportunity of [
      null,
      { ...fakeProduct().opportunity!, halalStatus: 'PENDING_REVIEW' },
    ]) {
      withFakeDb(fakeProduct({ opportunity }));
      const outcome = await executeFactoryJob('PRODUCT_TEST', { productId: 'prod-1' });
      assert.equal(outcome.status, 'HUMAN_REVIEW');
      if (opportunity) {
        assert.match(outcome.error ?? '', /no recognized halal verdict/);
      }
    }
  });

  it('blocks every factory action for NOT_ALLOWED opportunities (no provider calls)', async () => {
    withFakeDb(fakeProduct({ opportunity: {
      id: 'opp-1',
      title: 'LedgerLite bookkeeping planner',
      problemSolved: 'Manual bookkeeping is slow',
      targetAudience: 'indie developers',
      category: 'education',
      businessModel: 'Direct Sales',
      monetizationMethod: 'ONE_TIME_PURCHASE',
      halalStatus: 'NOT_ALLOWED',
    } }));
    const outcome = await executeFactoryJob('PRODUCT_PUBLISH', {
      productId: 'prod-1',
      // A real approval does not override the halal gate.
      humanApprovalToken: await issueTestToken(approvalStore, 'PUBLISH_PRODUCT', 'prod-1', PRODUCT_SCOPE()),
    });
    assert.equal(outcome.status, 'BLOCKED');
    assert.match(outcome.error ?? '', /NOT_ALLOWED/);
    withFakeDb(fakeProduct());
  });

  it('routes REVIEW_REQUIRED to HUMAN_REVIEW before any factory work', async () => {
    withFakeDb(fakeProduct({ opportunity: {
      id: 'opp-1',
      title: 'LedgerLite bookkeeping planner',
      problemSolved: 'Manual bookkeeping is slow',
      targetAudience: 'indie developers',
      category: 'education',
      businessModel: 'Direct Sales',
      monetizationMethod: 'ONE_TIME_PURCHASE',
      halalStatus: 'REVIEW_REQUIRED',
    } }));
    const outcome = await executeFactoryJob('PRODUCT_TEST', { productId: 'prod-1' });
    assert.equal(outcome.status, 'HUMAN_REVIEW');
    withFakeDb(fakeProduct());
  });

  it('re-screens persisted opportunity fields at the factory action boundary', async () => {
    const risky = fakeProduct({
      opportunity: {
        id: 'opp-1',
        title: 'LedgerLite bookkeeping planner',
        problemSolved: 'Manual bookkeeping is slow',
        targetAudience: 'indie developers',
        category: 'education',
        businessModel: 'interest-based lending',
        monetizationMethod: 'ONE_TIME_PURCHASE',
        halalStatus: 'HALAL',
      },
    });
    withFakeDb(risky);
    const outcome = await executeFactoryJob('PRODUCT_TEST', { productId: 'prod-1' }, {
      expectedOpportunityId: 'opp-1',
      lookupClearance: async () => false,
    });
    assert.equal(outcome.status, 'HUMAN_REVIEW');
    assert.match(outcome.error ?? '', /compliance gate/i);
    withFakeDb(fakeProduct());
  });

  it('fails as a safety dependency error when exact halal clearance lookup is unavailable', async () => {
    const financeOpportunity = {
      id: 'opp-1',
      title: 'Student planner',
      problemSolved: 'Help students organize lessons',
      targetAudience: 'Students',
      category: 'finance',
      businessModel: 'Direct Sales',
      monetizationMethod: 'ONE_TIME_PURCHASE',
      halalStatus: 'HALAL',
    };
    withFakeDb(fakeProduct({ opportunity: financeOpportunity }));
    const outcome = await executeFactoryJob('PRODUCT_TEST', { productId: 'prod-1' }, {
      expectedOpportunityId: 'opp-1',
      lookupClearance: async () => { throw new Error('clearance store unavailable'); },
    });
    assert.equal(outcome.status, 'FAILED');
    assert.match(outcome.error ?? '', /SAFETY_CHECK_UNAVAILABLE/);
    withFakeDb(fakeProduct());
  });

  it('refuses factory execution when the product link changes after runner preflight', async () => {
    withFakeDb(fakeProduct());
    const outcome = await executeFactoryJob('PRODUCT_TEST', { productId: 'prod-1' }, {
      expectedOpportunityId: 'opp-from-preflight',
    });
    assert.equal(outcome.status, 'HUMAN_REVIEW');
    assert.match(outcome.error ?? '', /link changed after preflight/i);
  });

  it('refuses an inconsistent product foreign key and loaded opportunity relation', async () => {
    const inconsistent = fakeProduct({
      opportunityId: 'opp-1',
      opportunity: {
        id: 'opp-other',
        title: 'LedgerLite bookkeeping planner',
        problemSolved: 'Manual bookkeeping is slow',
        targetAudience: 'indie developers',
        category: 'education',
        businessModel: 'Direct Sales',
        monetizationMethod: 'ONE_TIME_PURCHASE',
        halalStatus: 'HALAL',
      },
    });
    withFakeDb(inconsistent);
    const outcome = await executeFactoryJob('PRODUCT_TEST', { productId: 'prod-1' });
    assert.equal(outcome.status, 'HUMAN_REVIEW');
    assert.match(outcome.error ?? '', /consistent, verifiable linked opportunity/i);
    withFakeDb(fakeProduct());
  });

  it('maps halal BLOCKED above everything else in the status mapper', () => {
    assert.equal(
      mapFactoryOutcomeToStatus({ status: 'SUCCEEDED', summary: null }, true),
      'BLOCKED',
    );
    assert.equal(
      mapFactoryOutcomeToStatus({ status: 'DEGRADED', summary: null }, false),
      'DEGRADED',
    );
  });
});

describe('factory jobs: PRODUCT_TEST quality gates', () => {
  it('passes a complete spec through all gates', async () => {
    const outcome = await executeFactoryJob('PRODUCT_TEST', { productId: 'prod-1' });
    assert.equal(outcome.status, 'SUCCEEDED');
    const summary = outcome.summary as { passed: number; total: number };
    assert.equal(summary.passed, summary.total);
  });
});

describe('factory jobs: approval gates for high-impact actions', () => {
  it('PRODUCT_DEPLOY without a token returns HUMAN_REVIEW and deploys nothing', async () => {
    const outcome = await executeFactoryJob('PRODUCT_DEPLOY', { productId: 'prod-1' });
    assert.equal(outcome.status, 'HUMAN_REVIEW');
    const summary = outcome.summary as { message: string };
    assert.match(summary.message, /human approval/i);
  });

  it('PRODUCT_PUBLISH without a token returns HUMAN_REVIEW and publishes nothing', async () => {
    const outcome = await executeFactoryJob('PRODUCT_PUBLISH', { productId: 'prod-1' });
    assert.equal(outcome.status, 'HUMAN_REVIEW');
  });

  it('PRODUCT_DEPLOY with a valid approval but no provider stays DEGRADED (NOT_CONNECTED)', async () => {
    const outcome = await executeFactoryJob('PRODUCT_DEPLOY', {
      productId: 'prod-1',
      humanApprovalToken: await issueTestToken(approvalStore, 'DEPLOY_PRODUCT', 'prod-1', PRODUCT_SCOPE()),
    });
    assert.equal(outcome.status, 'DEGRADED');
    const summary = outcome.summary as { deployment: { status: string; deploymentId: string | null } };
    assert.equal(summary.deployment.status, 'DEPLOYMENT_NOT_CONNECTED');
    assert.equal(summary.deployment.deploymentId, null);
  });

  it('PRODUCT_PUBLISH with a valid approval but no provider stays DEGRADED (PUBLISHING_UNAVAILABLE)', async () => {
    const outcome = await executeFactoryJob('PRODUCT_PUBLISH', {
      productId: 'prod-1',
      humanApprovalToken: await issueTestToken(approvalStore, 'PUBLISH_PRODUCT', 'prod-1', PRODUCT_SCOPE()),
    });
    assert.equal(outcome.status, 'DEGRADED');
    const summary = outcome.summary as { publishing: { status: string; published: boolean } };
    assert.equal(summary.publishing.status, 'PUBLISHING_UNAVAILABLE');
    assert.equal(summary.publishing.published, false);
  });

  it('the legacy any-string token is refused (HUMAN_REVIEW) for deploy and publish', async () => {
    for (const jobType of ['PRODUCT_DEPLOY', 'PRODUCT_PUBLISH']) {
      for (const fake of ['token', 'token-abc', 'approve-1', 'x'.repeat(64)]) {
        const outcome = await executeFactoryJob(jobType, { productId: 'prod-1', humanApprovalToken: fake });
        assert.equal(outcome.status, 'HUMAN_REVIEW', `${jobType} must refuse string "${fake}"`);
      }
    }
  });

  it('a token issued for another product, another action, or a changed product state is refused', async () => {
    const otherProduct = await issueTestToken(approvalStore, 'DEPLOY_PRODUCT', 'prod-2', productApprovalScope({ id: 'prod-2', status: 'VALIDATED' }));
    assert.equal((await executeFactoryJob('PRODUCT_DEPLOY', { productId: 'prod-1', humanApprovalToken: otherProduct })).status, 'HUMAN_REVIEW');

    const wrongAction = await issueTestToken(approvalStore, 'PUBLISH_PRODUCT', 'prod-1', PRODUCT_SCOPE());
    assert.equal((await executeFactoryJob('PRODUCT_DEPLOY', { productId: 'prod-1', humanApprovalToken: wrongAction })).status, 'HUMAN_REVIEW');

    const staleScope = await issueTestToken(approvalStore, 'DEPLOY_PRODUCT', 'prod-1', productApprovalScope({ id: 'prod-1', status: 'DRAFT' }));
    assert.equal((await executeFactoryJob('PRODUCT_DEPLOY', { productId: 'prod-1', humanApprovalToken: staleScope })).status, 'HUMAN_REVIEW');
  });

  it('an expired token, or one whose approver session ended, is refused', async () => {
    const expired = await issueTestToken(approvalStore, 'DEPLOY_PRODUCT', 'prod-1', PRODUCT_SCOPE(), { now: new Date(Date.now() - 3_600_000) });
    assert.equal((await executeFactoryJob('PRODUCT_DEPLOY', { productId: 'prod-1', humanApprovalToken: expired })).status, 'HUMAN_REVIEW');

    const ended = await issueTestToken(approvalStore, 'DEPLOY_PRODUCT', 'prod-1', PRODUCT_SCOPE(), { sessionId: 'ended-session' });
    assert.equal((await executeFactoryJob('PRODUCT_DEPLOY', { productId: 'prod-1', humanApprovalToken: ended })).status, 'HUMAN_REVIEW');
  });

  it('PRODUCT_BUILD with no builder is honest DEGRADED (UNAVAILABLE)', async () => {
    const outcome = await executeFactoryJob('PRODUCT_BUILD', { productId: 'prod-1' });
    assert.equal(outcome.status, 'DEGRADED');
    const summary = outcome.summary as { buildStatus: string };
    assert.equal(summary.buildStatus, 'UNAVAILABLE');
  });

  it('unknown factory job type fails loudly', async () => {
    const outcome = await executeFactoryJob('NOT_A_JOB', { productId: 'prod-1' });
    assert.equal(outcome.status, 'FAILED');
  });
});
