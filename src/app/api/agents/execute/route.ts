import { NextResponse } from 'next/server';
import { agentRegistry } from '@/lib/agents/agent-registry';
import { AgentRequest, AgentType } from '@/lib/agents/types';
import { logger } from '@/lib/server-log';
import { db } from '@/lib/db';

import { guardBrowserOrOperator, readJsonBody } from '@/lib/security/guard';

const VALID_AGENT_TYPES: AgentType[] = [
  'research', 'validation', 'product', 'analytics', 'business-manager',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export async function POST(request: Request) {
  // --- SECURITY: rate limit + origin/operator gate, then parse the body ---
  const guard = await guardBrowserOrOperator(request, 'api:agents/execute', { max: 20, windowSeconds: 60 });
  if ('response' in guard) {
    logger.warn('Agent execution refused by security guard', { status: guard.status });
    return NextResponse.json(guard.response, { status: guard.status });
  }

  // --- Parse/validate the request body safely (size-capped) ---
  const bodyGuard = await readJsonBody(request, { surface: 'api:agents/execute' });
  if (!bodyGuard.ok) {
    logger.warn('Agent execution rejected: unsafe body', { status: bodyGuard.status });
    return NextResponse.json(
      { success: false, error: bodyGuard.error },
      { status: bodyGuard.status }
    );
  }
  const body = bodyGuard.value;

  const raw = body;
  const rawInput = isRecord(raw.input) ? raw.input : {};
  const topLevelOpportunityId = typeof raw.opportunityId === 'string' && raw.opportunityId.trim().length > 0
    ? raw.opportunityId.trim()
    : undefined;
  const nestedOpportunityId = typeof rawInput.opportunityId === 'string' && rawInput.opportunityId.trim().length > 0
    ? rawInput.opportunityId.trim()
    : undefined;
  if (topLevelOpportunityId && nestedOpportunityId && topLevelOpportunityId !== nestedOpportunityId) {
    return NextResponse.json(
      { success: false, error: 'Conflicting opportunity identifiers; execution refused' },
      { status: 400 },
    );
  }
  const linkedOpportunityId = topLevelOpportunityId ?? nestedOpportunityId;
  const agentRequest: AgentRequest = {
    agentType: raw.agentType as AgentType,
    action: typeof raw.action === 'string' ? raw.action : '',
    input: rawInput,
    ...(linkedOpportunityId ? { opportunityId: linkedOpportunityId } : {}),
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

  // A direct API dispatch must enforce the persisted opportunity verdict too.
  // Job Runner is not on this route, so linked verdicts are checked here before
  // AgentRegistry (and therefore before any agent/provider boundary).
  if (agentRequest.opportunityId) {
    try {
      const opportunity = await db.opportunity.findUnique({
        where: { id: agentRequest.opportunityId },
        select: { halalStatus: true },
      });
      if (!opportunity) {
        return NextResponse.json(
          { success: false, error: 'Linked opportunity was not found; execution refused' },
          { status: 404 },
        );
      }
      if (opportunity.halalStatus === 'NOT_ALLOWED') {
        return NextResponse.json(
          { success: false, error: 'HALAL_NOT_ALLOWED', status: 'BLOCKED' },
          { status: 403 },
        );
      }
      if (opportunity.halalStatus !== 'HALAL') {
        return NextResponse.json(
          { success: false, error: 'HALAL_REVIEW_REQUIRED', status: 'HUMAN_REVIEW' },
          { status: 409 },
        );
      }
    } catch (error) {
      logger.error('Linked opportunity safety lookup failed; refusing agent dispatch', error);
      return NextResponse.json(
        { success: false, error: 'Opportunity safety status unavailable; execution refused' },
        { status: 503 },
      );
    }
  }

  logger.info('Agent execution started', {
    agentType: agentRequest.agentType,
    action: agentRequest.action,
  });

  try {
    const result = await agentRegistry.executeAgent(agentRequest);

    if (!result.success && result.error === 'Agent not found') {
      return NextResponse.json(result, { status: 404 });
    }
    if (!result.success && result.error === 'HALAL_NOT_ALLOWED') {
      return NextResponse.json({ ...result, status: 'BLOCKED' }, { status: 403 });
    }
    if (!result.success && result.error === 'HALAL_REVIEW_REQUIRED') {
      return NextResponse.json({ ...result, status: 'HUMAN_REVIEW' }, { status: 409 });
    }
    if (!result.success && result.error === 'OPPORTUNITY_LOOKUP_FAILED') {
      logger.error('Linked opportunity safety recheck failed inside AgentRegistry; refusing dispatch');
      return NextResponse.json(
        { ...result, status: 'SERVICE_UNAVAILABLE', error: 'Opportunity safety status unavailable; execution refused' },
        { status: 503 },
      );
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
}