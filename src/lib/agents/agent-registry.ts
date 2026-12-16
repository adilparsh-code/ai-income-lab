import { BaseAgent } from './base-agent';
import { AgentType, AgentRequest, AgentResult } from './types';
import { ResearchAgent } from './research-agent';
import { ValidationAgent } from './validation-agent';
import { ProductAgent } from './product-agent';
import { AnalyticsAgent } from './analytics-agent';
import { BusinessManagerAgent } from './business-manager-agent';
import { screenAgentRequest } from './halal-safety-text';
import { evaluateHalalExecution } from '@/lib/halal-execution-gate';

class AgentRegistry {
  private agents: Map<AgentType, BaseAgent> = new Map();

  constructor() {
    this.initializeAgents();
  }

  private initializeAgents(): void {
    // Register all available agents
    this.agents.set('research', new ResearchAgent());
    this.agents.set('validation', new ValidationAgent());
    this.agents.set('product', new ProductAgent());
    this.agents.set('analytics', new AnalyticsAgent());
    this.agents.set('business-manager', new BusinessManagerAgent());
  }

  getAgent(type: AgentType): BaseAgent | undefined {
    return this.agents.get(type);
  }

  getAllAgents(): BaseAgent[] {
    return Array.from(this.agents.values());
  }

  getAgentById(id: string): BaseAgent | undefined {
    return Array.from(this.agents.values()).find(agent => agent.id === id);
  }

  private async evaluateLinkedOpportunityGate(request: AgentRequest): Promise<AgentResult | null> {
    const input = request.input && typeof request.input === 'object' && !Array.isArray(request.input)
      ? request.input
      : {};
    const topLevelId = typeof request.opportunityId === 'string' && request.opportunityId.trim()
      ? request.opportunityId.trim()
      : undefined;
    const nestedId = typeof input.opportunityId === 'string' && input.opportunityId.trim()
      ? input.opportunityId.trim()
      : undefined;

    if (topLevelId && nestedId && topLevelId !== nestedId) {
      return {
        success: false,
        output: {},
        reasoning: 'Conflicting linked opportunity identifiers; execution is held for human review.',
        evidenceType: 'AI_INFERENCE',
        error: 'HALAL_REVIEW_REQUIRED',
        executionTime: 0,
      };
    }

    const opportunityId = topLevelId ?? nestedId;
    if (!opportunityId) return null;

    // This is the final shared internal boundary. Never rely only on the HTTP
    // route or Job Runner: callers may invoke AgentRegistry directly.
    // The shared final gate must consider every allowlisted payload field as well
    // as the linked record. Otherwise a clean stored opportunity could mask
    // prohibited text in request arrays/scalars on direct registry callers.
    const verdict = await evaluateHalalExecution({
      objective: request.action,
      description: typeof input.description === 'string' ? input.description : '',
      category: typeof input.marketCategory === 'string'
        ? input.marketCategory
        : typeof input.category === 'string' ? input.category : '',
      businessModel: typeof input.businessModel === 'string' ? input.businessModel : '',
      monetizationMethod: typeof input.monetizationPreference === 'string'
        ? input.monetizationPreference
        : typeof input.monetizationMethod === 'string' ? input.monetizationMethod : '',
      extraText: Object.entries(input)
        .filter(([key]) => key !== 'opportunityId')
        .flatMap(([, value]) => typeof value === 'string'
          ? [value]
          : Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [])
        .join(' '),
      opportunityId,
    });

    if (verdict.allowed) return null;
    return {
      success: false,
      output: {},
      reasoning: verdict.reasons.join('; ') || 'Linked opportunity requires human review.',
      evidenceType: 'AI_INFERENCE',
      error: verdict.status === 'NOT_ALLOWED' ? 'HALAL_NOT_ALLOWED' : 'HALAL_REVIEW_REQUIRED',
      executionTime: 0,
    };
  }

  async executeAgent(request: AgentRequest): Promise<AgentResult> {
    // Final defence-in-depth gate: it must run before agent.execute/provider access.
    // It screens bounded scalar/array input before consulting linked persistence.
    const safety = screenAgentRequest(request);
    if (safety.status !== 'HALAL') {
      return {
        success: false,
        output: {},
        reasoning: safety.reasons.join('; '),
        evidenceType: 'AI_INFERENCE',
        error: safety.status === 'NOT_ALLOWED' ? 'HALAL_NOT_ALLOWED' : 'HALAL_REVIEW_REQUIRED',
        executionTime: 0,
      };
    }

    const linkedOpportunityGate = await this.evaluateLinkedOpportunityGate(request);
    if (linkedOpportunityGate) return linkedOpportunityGate;

    const agent = this.getAgent(request.agentType);
    
    if (!agent) {
      return {
        success: false,
        output: {},
        reasoning: `Agent type "${request.agentType}" not found in registry`,
        evidenceType: 'AI_INFERENCE',
        error: 'Agent not found',
        executionTime: 0,
      };
    }

    if (!agent.safeExecutionState) {
      return {
        success: false,
        output: {},
        reasoning: `${agent.name} is not in a safe execution state`,
        evidenceType: 'AI_INFERENCE',
        error: 'Agent not safe for execution',
        executionTime: 0,
      };
    }

    if (agent.status === 'PLANNED') {
      return {
        success: false,
        output: {},
        reasoning: `${agent.name} is still in planning phase and not available for execution`,
        evidenceType: 'AI_INFERENCE',
        error: 'Agent not yet available',
        executionTime: 0,
      };
    }

    const startTime = Date.now();
    try {
      const result = await agent.execute(request);
      const executionTime = Date.now() - startTime;
      return { ...result, executionTime };
    } catch (error) {
      const executionTime = Date.now() - startTime;
      return {
        success: false,
        output: {},
        reasoning: `Execution failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        evidenceType: 'AI_INFERENCE',
        error: error instanceof Error ? error.message : 'Unknown error',
        executionTime,
      };
    }
  }
}

export const agentRegistry = new AgentRegistry();