// Phase 4.5.2 — Job Runner tests.
// Hermetic: the DB and executors are injected; no real DB, network, or AI.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runJob, retryJob, isRetryableFailure, mapAgentOutcomeToStatus, type JobDb, type JobRunRow, type NewFailureRecordData } from '../job-runner';
import { validateJobPayload } from '../job-definitions';

/** Shape the runner's executeAgentJob seam accepts (subset of AgentResult). */
interface AgentResultLike {
  success: boolean;
  reasoning: string;
  evidenceType: string;
  capabilityStatus?: string;
  fallbackUsed?: boolean;
  executionTime: number;
  error?: string;
  safetyCheckUnavailable?: boolean;
  output?: unknown;
}

type AgentExecutor = (jobType: JobTypeLike, payload: Record<string, unknown>) => Promise<AgentResultLike>;
type JobTypeLike = Parameters<typeof runJob>[0];

function fakeDb(overrides: {
  opportunity?: Record<string, unknown> | null;
  product?: { opportunityId: string | null; opportunity: Record<string, unknown> | null } | null;
  productLookupError?: boolean;
  opportunityLookupFailures?: number;
  existing?: JobRunRow | null;
} = {}): { db: JobDb; rows: JobRunRow[]; recoveries: NewFailureRecordData[] } {
  const rows: JobRunRow[] = [];
  const recoveries: NewFailureRecordData[] = [];
  if (overrides.existing) rows.push(overrides.existing);
  let seq = 0;
  let opportunityLookupFailures = overrides.opportunityLookupFailures ?? 0;
  const db: JobDb = {
    opportunity: {
      async findUnique({ where }) {
        if (opportunityLookupFailures > 0) {
          opportunityLookupFailures -= 1;
          throw new Error('opportunity lookup failed');
        }
        if (overrides.opportunity === null) return null;
        const opp = overrides.opportunity ?? {
          id: where.id, title: 'Test Opp', problemSolved: 'p', category: 'Digital Products',
          businessModel: 'Direct Sales', monetizationMethod: 'ONE_TIME_PURCHASE', halalStatus: 'HALAL',
        };
        return opp as unknown as Awaited<ReturnType<JobDb['opportunity']['findUnique']>>;
      },
    },
    product: {
      async findUnique({ where }) {
        if (overrides.productLookupError) throw new Error('product lookup failed');
        if (overrides.product === null) return null;
        return (overrides.product ?? {
          opportunityId: 'opp-product-linked',
          opportunity: {
            id: 'opp-product-linked', title: 'Test Opp', problemSolved: 'p',
            targetAudience: 'Students', category: 'Digital Products',
            businessModel: 'Direct Sales', monetizationMethod: 'ONE_TIME_PURCHASE',
            halalStatus: 'HALAL',
          },
        }) as unknown as Awaited<ReturnType<NonNullable<JobDb['product']>['findUnique']>>;
      },
    },
    jobRun: {
      async findUnique({ where }) {
        return rows.find((r) => r.idempotencyKey === where.idempotencyKey) ?? null;
      },
      async findMany({ where }) {
        return rows.filter((row) => row.jobType === where.jobType && row.input === where.input && row.status === where.status);
      },
      async create({ data }) {
        const row: JobRunRow = {
          id: `job-${++seq}`,
          jobType: data.jobType,
          status: data.status,
          correlationId: data.correlationId,
          idempotencyKey: data.idempotencyKey,
          opportunityId: data.opportunityId,
          agentType: data.agentType,
          input: data.input,
          output: data.output,
          resultRef: data.resultRef,
          error: data.error,
          retryCount: data.retryCount,
          executionMode: data.executionMode,
          createdAt: new Date(),
          startedAt: data.startedAt,
          completedAt: data.completedAt,
        };
        rows.push(row);
        return row;
      },
      async update({ where, data }) {
        const row = rows.find((r) => r.id === where.id);
        if (!row) throw new Error('row not found');
        Object.assign(row, data as Partial<JobRunRow>);
        return row;
      },
    },
    failureRecord: {
      async create({ data }) {
        recoveries.push(data);
        return data;
      },
    },
  };
  return { db, rows, recoveries };
}

function okAgent(overrides: Partial<AgentResultLike> = {}): AgentExecutor {
  return async () => ({
    success: true,
    reasoning: 'ok',
    evidenceType: 'AI_INFERENCE',
    capabilityStatus: 'MOCKED',
    fallbackUsed: false,
    executionTime: 5,
    output: { agentLogId: 'log-1', halalStatus: 'HALAL', recommendation: 'ok' },
    ...overrides,
  });
}

describe('job payload validation (Phase 4.5.2)', () => {
  it('rejects RESEARCH without an objective', () => {
    const result = validateJobPayload('RESEARCH', {});
    assert.equal(result.valid, false);
    assert.ok(result.errors[0].includes('researchObjective'));
  });

  it('rejects PRODUCT with an unknown productType', () => {
    const result = validateJobPayload('PRODUCT', { productObjective: 'x', productType: 'NUCLEAR_PLANT' });
    assert.equal(result.valid, false);
    assert.ok(result.errors.join(' ').includes('productType'));
  });

  it('rejects BUSINESS_MANAGER without decisionScope', () => {
    const result = validateJobPayload('BUSINESS_MANAGER', {});
    assert.equal(result.valid, false);
  });

  it('rejects OPPORTUNITY_PIPELINE without objective and with bad stages', () => {
    assert.equal(validateJobPayload('OPPORTUNITY_PIPELINE', {}).valid, false);
    assert.equal(validateJobPayload('OPPORTUNITY_PIPELINE', { objective: 'x', stages: ['CHAOS'] }).valid, false);
  });

  it('accepts a well-formed payload', () => {
    assert.equal(validateJobPayload('RESEARCH', { researchObjective: 'Research demand for planners' }).valid, true);
    assert.equal(validateJobPayload('ANALYTICS', { opportunityId: 'opp-1' }).valid, true);
  });

  it('rejects oversized free-text fields', () => {
    const result = validateJobPayload('RESEARCH', { researchObjective: 'x'.repeat(5000) });
    assert.equal(result.valid, false);
    assert.ok(result.errors[0].includes('at most'));
  });
});

describe('job execution (Phase 4.5.2)', () => {
  it('executes a valid RESEARCH job through the injected executor and records SUCCEEDED', async () => {
    const { db, rows } = fakeDb();
    const outcome = await runJob('RESEARCH', { researchObjective: 'Demand for planners' }, 'corr-1',
      { db, executeAgentJob: okAgent() });

    assert.equal(outcome.status, 'SUCCEEDED');
    assert.equal(outcome.jobId, rows[0].id);
    assert.equal(outcome.executionMode, 'MOCKED');
    assert.equal(outcome.deduplicated, false);
    const stored = rows[rows.length - 1];
    assert.equal(stored.status, 'SUCCEEDED');
    assert.ok(stored.startedAt && stored.completedAt, 'durable timestamps recorded');
    assert.deepEqual(JSON.parse(stored.resultRef ?? '{}'), { agentLogId: 'log-1' });
  });

  it('persists QUEUED→RUNNING transitions and the correlation id', async () => {
    const { db, rows } = fakeDb();
    await runJob('ANALYTICS', { analyticsObjective: 'Review revenue' }, 'corr-abc', { db, executeAgentJob: okAgent() });
    const created = rows[0];
    assert.equal(created.status, 'SUCCEEDED');
    assert.equal(created.correlationId, 'corr-abc');
    assert.equal(created.idempotencyKey, 'ANALYTICS:corr-abc');
    assert.ok(created.startedAt, 'startedAt recorded');
    assert.ok(created.completedAt, 'completedAt recorded');
  });

  it('marks DEGRADED when the agent fell back, and FAILED on agent failure', async () => {
    const degraded = fakeDb();
    const degradedOutcome = await runJob('RESEARCH', { researchObjective: 'x' }, 'c1',
      { db: degraded.db, executeAgentJob: okAgent({ fallbackUsed: true }) });
    assert.equal(degradedOutcome.status, 'DEGRADED');
    assert.equal(degraded.recoveries[0]?.classification, 'PROVIDER_UNAVAILABLE');
    assert.equal(degraded.recoveries[0]?.recoveryState, 'RETRYING');

    const failed = fakeDb();
    const failedOutcome = await runJob('RESEARCH', { researchObjective: 'x' }, 'c2',
      { db: failed.db, executeAgentJob: okAgent({ success: false, error: 'AI failed after retries' }) });
    assert.equal(failedOutcome.status, 'FAILED');
  });

  it('fails a job for a missing opportunity without invoking any agent', async () => {
    const { db } = fakeDb({ opportunity: null });
    let agentCalled = false;
    const outcome = await runJob('RESEARCH', { researchObjective: 'x', opportunityId: 'nope' }, 'c3',
      { db, executeAgentJob: async () => { agentCalled = true; throw new Error('must not run'); } });
    assert.equal(outcome.status, 'FAILED');
    assert.ok(outcome.error?.includes('not found'));
    assert.equal(agentCalled, false, 'agent must not be invoked for a missing opportunity');
  });

  it('rejects invalid payloads before creating rows or calling agents', async () => {
    const { db, rows } = fakeDb();
    let agentCalled = false;
    const outcome = await runJob('PRODUCT', { productType: 'SAAS' }, 'c4',
      { db, executeAgentJob: async () => { agentCalled = true; throw new Error('must not run'); } });
    assert.equal(outcome.status, 'FAILED');
    assert.ok(outcome.error?.includes('productObjective'));
    assert.equal(rows.length, 0, 'no row is created for an invalid payload');
    assert.equal(agentCalled, false);
  });
});

describe('halal gating (Phase 4.5.2)', () => {
  it('hard-blocks NOT_ALLOWED opportunities before any agent/AI invocation', async () => {
    const { db, rows } = fakeDb({
      opportunity: {
        id: 'opp-1', title: 'T', problemSolved: 'p', category: ' Gambling ',
        businessModel: 'Betting', monetizationMethod: 'AD_SUPPORTED', halalStatus: 'NOT_ALLOWED',
      },
    });
    let agentCalled = false;
    const outcome = await runJob('RESEARCH', { researchObjective: 'x', opportunityId: 'opp-1' }, 'c5',
      { db, executeAgentJob: async () => { agentCalled = true; throw new Error('must not run'); } });

    assert.equal(outcome.status, 'BLOCKED');
    assert.equal(agentCalled, false, 'NOT_ALLOWED must never reach an agent or AI provider');
    assert.equal(rows.length, 1, 'the BLOCKED job is durably recorded');
    assert.equal(rows[0].status, 'BLOCKED');
    assert.ok(rows[0].error?.includes('NOT_ALLOWED'));
  });

  it('routes REVIEW_REQUIRED to HUMAN_REVIEW with no autonomous execution', async () => {
    const { db } = fakeDb({
      opportunity: {
        id: 'opp-2', title: 'T', problemSolved: 'p', category: 'c',
        businessModel: 'b', monetizationMethod: 'ONE_TIME_PURCHASE', halalStatus: 'REVIEW_REQUIRED',
      },
    });
    let agentCalled = false;
    const outcome = await runJob('VALIDATION', { validationObjective: 'x', opportunityId: 'opp-2' }, 'c6',
      { db, executeAgentJob: async () => { agentCalled = true; throw new Error('must not run'); } });
    assert.equal(outcome.status, 'HUMAN_REVIEW');
    assert.equal(agentCalled, false);
  });

  it('fails closed for productId-only factory jobs with unknown or risky linked opportunity', async () => {
    for (const opportunity of [
      {
        id: 'opp-unknown', title: 'Education planner', problemSolved: 'Planner',
        targetAudience: 'Students', category: 'education', businessModel: 'Direct Sales',
        monetizationMethod: 'ONE_TIME_PURCHASE', halalStatus: 'PENDING_REVIEW',
      },
      {
        id: 'opp-risky', title: 'Education planner', problemSolved: 'Planner',
        targetAudience: 'Students', category: 'education', businessModel: 'interest-based lending',
        monetizationMethod: 'ONE_TIME_PURCHASE', halalStatus: 'HALAL',
      },
    ]) {
      const { db } = fakeDb({ product: { opportunityId: opportunity.id, opportunity } });
      let factoryCalls = 0;
      const outcome = await runJob('PRODUCT_DEPLOY', {
        productId: 'product-linked', humanApprovalToken: 'valid-token',
      }, `factory-product-only-${opportunity.id}`, {
        db,
        executeFactoryJob: async () => { factoryCalls += 1; return { status: 'SUCCEEDED', summary: null }; },
      });
      assert.equal(outcome.status, 'HUMAN_REVIEW');
      assert.equal(factoryCalls, 0);
    }
  });

  it('fails closed when product-linked opportunity is absent or product lookup fails', async () => {
    for (const override of [
      { product: { opportunityId: null, opportunity: null } },
      { productLookupError: true },
    ]) {
      const { db } = fakeDb(override);
      let factoryCalls = 0;
      const outcome = await runJob('PRODUCT_DEPLOY', {
        productId: 'product-linked', humanApprovalToken: 'valid-token',
      }, `factory-product-preflight-${Boolean(override.productLookupError)}`, {
        db,
        executeFactoryJob: async () => { factoryCalls += 1; return { status: 'SUCCEEDED', summary: null }; },
      });
      assert.equal(outcome.status, override.productLookupError ? 'FAILED' : 'HUMAN_REVIEW');
      if (override.productLookupError) assert.match(outcome.error ?? '', /SAFETY_CHECK_UNAVAILABLE/);
      assert.equal(factoryCalls, 0);
    }
  });

  it('retries a transient AgentRegistry safety re-check failure on the same correlation ID', async () => {
    const { db, rows } = fakeDb({
      opportunity: {
        id: 'opp-registry-recheck', title: 'Student planner',
        problemSolved: 'Organize lessons', targetAudience: 'Students',
        category: 'Digital Products', businessModel: 'Direct Sales',
        monetizationMethod: 'ONE_TIME_PURCHASE', halalStatus: 'HALAL',
      },
    });
    let executorCalls = 0;
    const executeAgentJob: AgentExecutor = async () => {
      executorCalls += 1;
      if (executorCalls === 1) {
        return {
          success: false,
          reasoning: 'Safety record could not be re-verified',
          evidenceType: 'AI_INFERENCE',
          error: 'HALAL_REVIEW_REQUIRED',
          safetyCheckUnavailable: true,
          executionTime: 0,
        };
      }
      return await okAgent()('RESEARCH', {});
    };

    const first = await runJob(
      'RESEARCH',
      { researchObjective: 'Research student planner demand', opportunityId: 'opp-registry-recheck' },
      'registry-recheck-retry',
      { db, executeAgentJob },
    );
    assert.equal(first.status, 'FAILED');
    assert.match(first.error ?? '', /SAFETY_CHECK_UNAVAILABLE/);
    assert.equal(rows.length, 1);

    const second = await runJob(
      'RESEARCH',
      { researchObjective: 'Research student planner demand', opportunityId: 'opp-registry-recheck' },
      'registry-recheck-retry',
      { db, executeAgentJob },
    );
    assert.equal(second.status, 'SUCCEEDED');
    assert.equal(rows.length, 1);
    assert.equal(executorCalls, 2);
  });

  it('retries a transient opportunity preflight lookup failure on the same correlation ID', async () => {
    const { db, rows } = fakeDb({ opportunityLookupFailures: 1 });
    let agentCalls = 0;
    const first = await runJob(
      'RESEARCH',
      { researchObjective: 'Research student planner demand', opportunityId: 'opp-retry' },
      'opportunity-preflight-retry',
      { db, executeAgentJob: async () => { agentCalls += 1; return await okAgent()('RESEARCH', {}); } },
    );
    assert.equal(first.status, 'FAILED');
    assert.match(first.error ?? '', /SAFETY_CHECK_UNAVAILABLE/);
    assert.equal(agentCalls, 0);
    assert.equal(rows.length, 1);

    const second = await runJob(
      'RESEARCH',
      { researchObjective: 'Research student planner demand', opportunityId: 'opp-retry' },
      'opportunity-preflight-retry',
      { db, executeAgentJob: async () => { agentCalls += 1; return await okAgent()('RESEARCH', {}); } },
    );
    assert.equal(second.status, 'SUCCEEDED');
    assert.equal(agentCalls, 1);
    assert.equal(rows.length, 1);
  });

  it('holds linked factory jobs when the persisted verdict is unknown or stored fields require review', async () => {
    let factoryCalled = false;
    const unknown = fakeDb({
      product: { opportunityId: 'opp-unknown', opportunity: {
        id: 'opp-unknown', title: 'Education planner', problemSolved: 'Planner',
        targetAudience: 'Students', category: 'education', businessModel: 'Direct Sales',
        monetizationMethod: 'ONE_TIME_PURCHASE', halalStatus: 'PENDING_REVIEW',
      } },
    });
    const unknownOutcome = await runJob('PRODUCT_DEPLOY', {
      productId: 'product-1', opportunityId: 'opp-unknown', humanApprovalToken: 'approved',
    }, 'factory-unknown', {
      db: unknown.db,
      executeFactoryJob: async () => { factoryCalled = true; throw new Error('factory must not run'); },
    });
    assert.equal(unknownOutcome.status, 'HUMAN_REVIEW');
    assert.equal(factoryCalled, false);

    const risky = fakeDb({
      product: { opportunityId: 'opp-risky', opportunity: {
        id: 'opp-risky', title: 'Education planner', problemSolved: 'Planner',
        targetAudience: 'Students', category: 'finance', businessModel: 'Direct Sales',
        monetizationMethod: 'ONE_TIME_PURCHASE', halalStatus: 'HALAL',
      } },
    });
    const riskyOutcome = await runJob('PRODUCT_DEPLOY', {
      productId: 'product-2', opportunityId: 'opp-risky', humanApprovalToken: 'approved',
    }, 'factory-risky', {
      db: risky.db,
      executeFactoryJob: async () => { factoryCalled = true; throw new Error('factory must not run'); },
    });
    assert.equal(riskyOutcome.status, 'HUMAN_REVIEW');
    assert.equal(factoryCalled, false);
  });

  it('upgrades to BLOCKED when the payload itself screens as NOT_ALLOWED (no opportunity)', async () => {
    const { db } = fakeDb();
    const outcome = await runJob('RESEARCH', { researchObjective: 'Launch a gambling and betting affiliate site' }, 'c7',
      { db, executeAgentJob: okAgent() });
    assert.equal(outcome.status, 'BLOCKED');
    assert.ok(outcome.error === null || typeof outcome.error === 'string');
  });
});

describe('idempotency & correlation (Phase 4.5.2)', () => {
  it('returns the existing terminal row without re-executing', async () => {
    const { db } = fakeDb();
    const first = await runJob('RESEARCH', { researchObjective: 'x' }, 'same-corr', { db, executeAgentJob: okAgent() });
    let calls = 0;
    const second = await runJob('RESEARCH', { researchObjective: 'x' }, 'same-corr', {
      db,
      executeAgentJob: async () => { calls += 1; throw new Error('must not run'); },
    });
    assert.equal(second.deduplicated, true, 're-dispatch is deduplicated');
    assert.equal(second.jobId, first.jobId);
    assert.equal(second.status, 'SUCCEEDED');
    assert.equal(calls, 0, 'completed work is never re-executed');
  });

  it('generates distinct correlation ids when none is supplied', async () => {
    const { db } = fakeDb();
    const a = await runJob('RESEARCH', { researchObjective: 'x' }, undefined, { db, executeAgentJob: okAgent() });
    const b = await runJob('RESEARCH', { researchObjective: 'x' }, undefined, { db, executeAgentJob: okAgent() });
    assert.notEqual(a.jobId, b.jobId);
  });
});

describe('retry policy (Phase 4.5.2)', () => {
  it('classifies only DEGRADED as retryable', () => {
    for (const status of ['DEGRADED'] as const) assert.ok(isRetryableFailure(status));
    for (const status of ['SUCCEEDED', 'FAILED', 'BLOCKED', 'HUMAN_REVIEW', 'QUEUED', 'RUNNING'] as const) {
      assert.equal(isRetryableFailure(status), false, `${status} must not be blindly retried`);
    }
  });

  it('retry uses a fresh correlation id and can succeed', async () => {
    const { db } = fakeDb();
    const outcome = await retryJob('RESEARCH', { researchObjective: 'x' }, { db, executeAgentJob: okAgent() });
    assert.equal(outcome.status, 'SUCCEEDED');
    assert.ok(outcome.jobId !== 'n/a');
  });

  it('enforces the configured retry budget for matching degraded attempts', async () => {
    const { db, rows } = fakeDb();
    const options = { db, executeAgentJob: okAgent({ fallbackUsed: true }) };
    const payload = { researchObjective: 'bounded retry' };
    assert.equal((await retryJob('RESEARCH', payload, options)).status, 'DEGRADED');
    assert.equal((await retryJob('RESEARCH', payload, options)).status, 'DEGRADED');
    const refused = await retryJob('RESEARCH', payload, options);
    assert.equal(refused.status, 'FAILED');
    assert.match(refused.error ?? '', /Retry limit/);
    assert.equal(rows.length, 2);
  });
});

describe('pipeline workflow job (Phase 4.5.2)', () => {
  it('maps COMPLETED pipeline runs to SUCCEEDED with a run reference', async () => {
    const { db, rows } = fakeDb();
    const outcome = await runJob('OPPORTUNITY_PIPELINE', { objective: 'Build a planner product' }, 'c10',
      {
        db,
        executePipelineJob: async () => ({ status: 'COMPLETED', runId: 'run-1', steps: [1, 2, 3] }),
      });
    assert.equal(outcome.status, 'SUCCEEDED');
    assert.deepEqual(JSON.parse(rows[rows.length - 1].resultRef ?? '{}'), { pipelineRunId: 'run-1' });
    assert.equal((outcome.result as { stepsExecuted?: number }).stepsExecuted, 3);
  });

  it('hard-blocked pipeline runs record BLOCKED with zero steps executed', async () => {
    const { db } = fakeDb();
    const outcome = await runJob('OPPORTUNITY_PIPELINE', { objective: 'x', opportunityId: 'opp-1' }, 'c11',
      {
        db,
        executePipelineJob: async () => ({ status: 'BLOCKED', runId: 'run-2', steps: [] }),
      });
    assert.equal(outcome.status, 'BLOCKED');
    assert.equal((outcome.result as { blockedWithZeroSteps?: boolean }).blockedWithZeroSteps, true);
  });

  it('maps HUMAN_REVIEW pipeline runs to HUMAN_REVIEW', async () => {
    const { db } = fakeDb();
    const outcome = await runJob('OPPORTUNITY_PIPELINE', { objective: 'x' }, 'c12',
      { db, executePipelineJob: async () => ({ status: 'HUMAN_REVIEW', runId: 'run-3', steps: [1] }) });
    assert.equal(outcome.status, 'HUMAN_REVIEW');
  });
});

describe('status mapping invariants (Phase 4.5.2)', () => {
  it('blocking and review dominate success', () => {
    assert.equal(mapAgentOutcomeToStatus({ success: true }, false, true), 'BLOCKED');
    assert.equal(mapAgentOutcomeToStatus({ success: true }, true, false), 'HUMAN_REVIEW');
    assert.equal(mapAgentOutcomeToStatus({ success: true }, true, true), 'BLOCKED');
    assert.equal(mapAgentOutcomeToStatus({ success: true, fallbackUsed: true }, false, false), 'DEGRADED');
    assert.equal(mapAgentOutcomeToStatus({ success: false, fallbackUsed: true }, false, false), 'DEGRADED');
    assert.equal(mapAgentOutcomeToStatus({ success: false, error: 'HALAL_REVIEW_REQUIRED' }, false, false), 'HUMAN_REVIEW');
    assert.equal(mapAgentOutcomeToStatus({ success: false, error: 'HALAL_NOT_ALLOWED' }, false, false), 'BLOCKED');
    assert.equal(mapAgentOutcomeToStatus({ success: false }, false, false), 'FAILED');
    assert.equal(mapAgentOutcomeToStatus({ success: true }, false, false), 'SUCCEEDED');
  });
});


describe('pre-dispatch halal screening for string arrays (Phase 6B.2)', () => {
  it('blocks prohibited terms in every relevant array without agent dispatch', async () => {
    const inputs = [
      { constraints: ['gambling casino site'] },
      { validationConstraints: ['gambling casino site'] },
      { keyAssumptions: ['gambling casino site'] },
      { halalRequirements: ['gambling casino site'] },
    ];
    for (const [index, extra] of inputs.entries()) {
      const { db } = fakeDb();
      let agentCalls = 0;
      const outcome = await runJob(
        'RESEARCH',
        { researchObjective: 'Research an educational planner', ...extra },
        `array-block-${index}`,
        { db, executeAgentJob: async () => { agentCalls += 1; throw new Error('must not dispatch'); } },
      );
      assert.equal(outcome.status, 'BLOCKED');
      assert.equal(agentCalls, 0);
    }
  });

  it('holds review-required terms in arrays before agent dispatch', async () => {
    const { db } = fakeDb();
    let agentCalls = 0;
    const outcome = await runJob(
      'RESEARCH',
      { researchObjective: 'Research a service', constraints: ['interest-based finance'] },
      'array-review',
      { db, executeAgentJob: async () => { agentCalls += 1; throw new Error('must not dispatch'); } },
    );
    assert.equal(outcome.status, 'HUMAN_REVIEW');
    assert.equal(agentCalls, 0);
  });

  it('allows clean allowlisted string arrays to reach the executor', async () => {
    const { db } = fakeDb();
    let agentCalls = 0;
    const outcome = await runJob(
      'RESEARCH',
      { researchObjective: 'Research an educational planner', constraints: ['keep costs low'] },
      'array-clean',
      { db, executeAgentJob: async () => { agentCalls += 1; return await okAgent()('RESEARCH', {}); } },
    );
    assert.equal(outcome.status, 'SUCCEEDED');
    assert.equal(agentCalls, 1);
  });
});

describe('unknown job type (Phase 4.5.2)', () => {
  it('is rejected by the type guard', async () => {
    const { isJobType } = await import('../types');
    assert.equal(isJobType('DESTROY_ALL_DATA'), false);
    assert.equal(isJobType('RESEARCH'), true);
    assert.equal(isJobType('OPPORTUNITY_PIPELINE'), true);
  });
});


describe('transient halal evidence dependency recovery', () => {
  it('rechecks safety evidence for the same idempotency key after a lookup failure', async () => {
    const { db, rows } = fakeDb({
      opportunity: {
        id: 'opp-clearance',
        title: 'Educational planner',
        problemSolved: 'Help students organize lessons',
        targetAudience: 'Students',
        category: 'finance',
        businessModel: 'Direct Sales',
        monetizationMethod: 'ONE_TIME_PURCHASE',
        halalStatus: 'HALAL',
      },
    });
    let lookups = 0;
    db.halalReview = {
      async findFirst() {
        lookups += 1;
        if (lookups === 1) throw new Error('clearance store unavailable');
        return { id: 'clearance-1' };
      },
    };

    const first = await runJob(
      'RESEARCH',
      { researchObjective: 'Research student planner demand', opportunityId: 'opp-clearance' },
      'same-correlation',
      { db, executeAgentJob: okAgent() },
    );
    assert.equal(first.status, 'FAILED');
    assert.match(first.error ?? '', /SAFETY_CHECK_UNAVAILABLE/);
    assert.equal(rows.length, 1);

    const second = await runJob(
      'RESEARCH',
      { researchObjective: 'Research student planner demand', opportunityId: 'opp-clearance' },
      'same-correlation',
      { db, executeAgentJob: okAgent() },
    );
    assert.equal(second.status, 'SUCCEEDED');
    assert.equal(rows.length, 1, 'the existing idempotency row is resumed, not duplicated');
    assert.equal(lookups, 2, 'the safety evidence dependency is rechecked');
  });
});


describe('factory boundary safety evidence forwarding', () => {
  it('forwards the exact opportunity ID and clearance lookup to factory execution', async () => {
    const { db } = fakeDb();
    db.halalReview = { async findFirst() { return { id: 'clearance-1' }; } };
    let expectedOpportunityId: string | undefined;
    let hasClearanceLookup = false;

    const outcome = await runJob(
      'PRODUCT_TEST',
      { productId: 'product-linked' },
      'factory-clearance-forwarding',
      {
        db,
        executeFactoryJob: async (_jobType, _payload, factoryOptions) => {
          expectedOpportunityId = factoryOptions?.expectedOpportunityId;
          hasClearanceLookup = typeof factoryOptions?.lookupClearance === 'function';
          return { status: 'SUCCEEDED', summary: null };
        },
      },
    );

    assert.equal(outcome.status, 'SUCCEEDED');
    assert.equal(expectedOpportunityId, 'opp-product-linked');
    assert.equal(hasClearanceLookup, true);
  });
});
