import { NextResponse } from 'next/server';
import { agentRegistry } from '@/lib/agents/agent-registry';
import type { AgentRequest, AgentResult, AgentType } from '@/lib/agents/types';
import { evaluateHalalExecution, type HalalExecutionInput } from '@/lib/halal-execution-gate';
import { logger } from '@/lib/server-log';
import { guardBrowserOrOperator, readJsonBody } from '@/lib/security/guard';

const VALID_AGENT_TYPES: AgentType[] = [
  'research', 'validation', 'product', 'analytics', 'business-manager',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

type GuardResult = { response: unknown; status: number } | Record<string, never>;
type BodyResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; status: number; error: string };

/** Explicit seams keep the HTTP safety boundary hermetically testable. */
export interface AgentExecutionHandlerDependencies {
  guard: (request: Request) => Promise<GuardResult>;
  readBody: (request: Request) => Promise<BodyResult>;
  evaluate: (input: HalalExecutionInput) => ReturnType<typeof evaluateHalalExecution>;
  executeAgent: (request: AgentRequest) => Promise<AgentResult>;
}

export function createAgentExecutionHandler(dependencies: AgentExecutionHandlerDependencies) {
  return async function handleAgentExecution(request: Request) {
    // --- SECURITY: rate limit + origin/operator gate, then parse the body ---
    const guard = await dependencies.guard(request);
    if ('response' in guard) {
      logger.warn('Agent execution refused by security guard', { status: guard.status });
      return NextResponse.json(guard.response, { status: guard.status });
    }

    // --- Parse/validate the request body safely (size-capped) ---
    const bodyGuard = await dependencies.readBody(request);
    if (!bodyGuard.ok) {
      logger.warn('Agent execution rejected: unsafe body', { status: bodyGuard.status });
      return NextResponse.json(
        { success: false, error: bodyGuard.error },
        { status: bodyGuard.status }
      );
    }
    const raw = bodyGuard.value;

    const agentRequest: AgentRequest = {
      agentType: raw.agentType as AgentType,
      action: typeof raw.action === 'string' ? raw.action : '',
      input: isRecord(raw.input) ? raw.input : {},
      ...(typeof raw.opportunityId === 'string' && raw.opportunityId.length > 0
        ? { opportunityId: raw.opportunityId }
        : {}),
    };

    if (typeof agentRequest.agentType !== 'string' || !VALID_AGENT_TYPES.includes(agentRequest.agentType)) {
      logger.warn('Agent execution rejected: unknown agentType', { agentType: agentRequest.agentType });
      return NextResponse.json(
        { success: false, error: `Unknown agentType. Must be one of: ${VALID_AGENT_TYPES.join(', ')}` },
        { status: 400 }
      );
    }

    if (typeof agentRequest.action !== 'string' || agentRequest.action.trim().length === 0) {
      return NextResponse.json({ success: false, error: 'action is required and must be a non-empty string' }, { status: 400 });
    }

    const objective = [
      agentRequest.action,
      ...Object.values(agentRequest.input).filter((value): value is string => typeof value === 'string'),
    ].join(' ').slice(0, 12_000);
    const safetyInput: Record<string, unknown> = {
      ...agentRequest.input,
      ...(typeof agentRequest.opportunityId === 'string'
        ? { opportunityId: agentRequest.opportunityId }
        : {}),
    };
    const gate = await dependencies.evaluate({
      objective,
      description: [
        safetyInput.customerProblem,
        safetyInput.problemSolved,
        safetyInput.productObjective,
        safetyInput.validationObjective,
        safetyInput.analyticsObjective,
        safetyInput.analysisObjective,
        safetyInput.researchObjective,
        safetyInput.objective,
      ].filter((value): value is string => typeof value === 'string').join(' '),
      category: typeof safetyInput.category === 'string' ? safetyInput.category : '',
      businessModel: typeof safetyInput.businessModel === 'string' ? safetyInput.businessModel : '',
      monetizationMethod: typeof safetyInput.monetizationPreference === 'string'
        ? safetyInput.monetizationPreference
        : typeof safetyInput.monetizationMethod === 'string' ? safetyInput.monetizationMethod : '',
      extraText: Array.isArray(safetyInput.halalRequirements)
        ? safetyInput.halalRequirements.filter((value): value is string => typeof value === 'string').join(' ')
        : '',
      opportunityId: agentRequest.opportunityId
        ?? (typeof safetyInput.opportunityId === 'string' ? safetyInput.opportunityId : undefined),
    });
    if (!gate.allowed) {
      const blocked = gate.status === 'NOT_ALLOWED';
      const result: AgentResult & {
        halalStatus: 'NOT_ALLOWED' | 'REVIEW_REQUIRED';
        humanReviewRequired: boolean;
      } = {
        success: false,
        output: {},
        reasoning: blocked
          ? 'Execution blocked by halal compliance screening; no agent or AI provider was invoked.'
          : 'Execution held for qualified human review; no agent or AI provider was invoked.',
        evidenceType: 'AI_INFERENCE',
        error: blocked ? 'HALAL_NOT_ALLOWED' : 'HALAL_REVIEW_REQUIRED',
        halalStatus: gate.status,
        humanReviewRequired: !blocked,
        executionTime: 0,
      };
      logger.warn('Direct agent execution held by halal gate', { verdict: gate.status, agentType: agentRequest.agentType });
      return NextResponse.json(result, { status: blocked ? 409 : 202 });
    }

    logger.info('Agent execution started', {
      agentType: agentRequest.agentType,
      action: agentRequest.action,
    });

    try {
      const result = await dependencies.executeAgent(agentRequest);

      if (!result.success && result.error === 'Agent not found') {
        return NextResponse.json(result, { status: 404 });
      }

      return NextResponse.json(result);
    } catch (error) {
      // Never leak stack traces, secrets, or internal details to the client.
      logger.error('Agent execution failed unexpectedly', error, {
        agentType: agentRequest.agentType,
      });
      return NextResponse.json(
        { success: false, error: 'An unexpected error occurred while executing the agent' },
        { status: 500 }
      );
    }
  };
}

export const POST = createAgentExecutionHandler({
  guard: async (request) => {
    const result = await guardBrowserOrOperator(request, 'api:agents/execute', { max: 20, windowSeconds: 60 });
    return 'response' in result ? { response: result.response, status: result.status } : {};
  },
  readBody: async (request) => {
    const result = await readJsonBody(request, { surface: 'api:agents/execute' });
    return result.ok
      ? { ok: true, value: result.value }
      : { ok: false, status: result.status, error: result.error };
  },
  evaluate: evaluateHalalExecution,
  executeAgent: (request) => agentRegistry.executeAgent(request),
});
