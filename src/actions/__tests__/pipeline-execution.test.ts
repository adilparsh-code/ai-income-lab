import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  executeAdminGuardedPipelineRun,
  executePipelineRunWithDependencies,
  type PipelineExecutionDependencies,
} from '../pipeline-execution';
import type { PipelineRequest, PipelineRunResult } from '@/lib/ruflo/orchestrator';

function makeDependencies(status: 'NOT_ALLOWED' | 'REVIEW_REQUIRED') {
  let pipelineCalls = 0;
  const dependencies: PipelineExecutionDependencies = {
    evaluate: async () => ({
      allowed: false,
      status,
      reasons: ['deterministic regression-test verdict'],
    }),
    runPipeline: async (_input: PipelineRequest) => {
      pipelineCalls += 1;
      throw new Error('runPipeline must not be invoked for a blocked verdict');
    },
  };
  return { dependencies, getPipelineCalls: () => pipelineCalls };
}

describe('executePipelineRun halal server-action boundary', () => {
  for (const status of ['NOT_ALLOWED', 'REVIEW_REQUIRED'] as const) {
    it(`returns a serializable ${status} PipelineRunResult without dispatching the orchestrator`, async () => {
      const test = makeDependencies(status);
      const result = await executePipelineRunWithDependencies(
        { objective: 'Run an educational product pipeline' },
        test.dependencies,
      );

      assert.equal(result.ok, true);
      if (!result.ok) return;

      const expectedStatus = status === 'NOT_ALLOWED' ? 'BLOCKED' : 'HUMAN_REVIEW';
      assert.equal(result.run.status, expectedStatus);
      assert.deepEqual(result.run.steps, []);
      assert.equal(result.run.executionTime, 0);
      assert.equal(result.run.humanReviewRequired, status === 'REVIEW_REQUIRED');
      assert.equal(result.run.progress.length, 5);
      assert.ok(result.run.progress.every((stage) => stage.state === 'SKIPPED'));
      assert.deepEqual(result.run.experimentPlan, []);
      assert.equal(typeof result.run.findings, 'object');
      assert.equal(typeof result.run.provenance, 'string');
      assert.match(result.run.reasoning, /no agent or AI provider was invoked/i);
      assert.equal(test.getPipelineCalls(), 0);
      assert.doesNotThrow(() => JSON.stringify(result));
    });
  }
});


describe('pipeline boundary with array context', () => {
  it('passes bounded halalRequirements arrays to the gate and prevents dispatch for a review hit', async () => {
    let calls=0;
    const result=await executePipelineRunWithDependencies(
      {objective:'Review a business plan', halalRequirements:['conventional finance lending']},
      {
        evaluate: async (input) => /conventional finance/i.test(input.extraText)
          ? {allowed:false,status:'REVIEW_REQUIRED',reasons:['array review']}
          : {allowed:true,status:'HALAL',reasons:[]},
        runPipeline: async () => {calls++; throw new Error('unexpected dispatch');},
      },
    );
    assert.equal(result.ok,true);
    if(result.ok){assert.equal(result.run.status,'HUMAN_REVIEW');assert.equal(result.run.executionTime,0);}
    assert.equal(calls,0);
  });
});

describe('executePipelineRun actual admin guard boundary', () => {
  it('rejects an unauthenticated action before evaluating halal or dispatching', async () => {
    let evaluateCalls=0;
    let pipelineCalls=0;
    let error: unknown;
    try {
      await executeAdminGuardedPipelineRun(
        {objective:'Build a school learning app'},
        {
          requireAdmin: async () => { throw new Error('Unauthorized: admin session required.'); },
          evaluate: async () => {evaluateCalls++; return {allowed:true,status:'HALAL',reasons:[]};},
          runPipeline: async (_input) => {pipelineCalls++; throw new Error('must not dispatch');},
        },
      );
    } catch (caught) { error=caught; }
    assert.ok(error instanceof Error);
    assert.match((error as Error).message,/Unauthorized/);
    assert.equal(evaluateCalls,0);
    assert.equal(pipelineCalls,0);
  });

  it('runs the gate and still prevents dispatch for a human-review decision after admin auth', async () => {
    let adminCalls=0;
    let pipelineCalls=0;
    const result=await executeAdminGuardedPipelineRun(
      {objective:'Review a financing idea'},
      {
        requireAdmin: async () => {adminCalls++; return {id:'test-admin'};},
        evaluate: async () => ({allowed:false,status:'REVIEW_REQUIRED',reasons:['review']}),
        runPipeline: async (_input) => {pipelineCalls++; throw new Error('must not dispatch');},
      },
    );
    assert.equal(adminCalls,1);
    assert.equal(pipelineCalls,0);
    assert.equal(result.ok,true);
    if(result.ok) assert.equal(result.run.status,'HUMAN_REVIEW');
  });
});
