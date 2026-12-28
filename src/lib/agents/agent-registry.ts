import { BaseAgent } from './base-agent';
import { AgentType, AgentRequest, AgentResult } from './types';
import { ResearchAgent } from './research-agent';
import { ValidationAgent } from './validation-agent';
import { ProductAgent } from './product-agent';
import { AnalyticsAgent } from './analytics-agent';
import { BusinessManagerAgent } from './business-manager-agent';
import { screenAgentRequest } from './halal-safety-text';
import { evaluateHalalExecution } from '@/lib/halal-execution-gate';

function nonBlankString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export type LinkedOpportunityGate = (args: {
  objective: string;
  description?: string;
  category?: string;
  businessModel?: string;
  monetizationMethod?: string;
  opportunityId: string;
}) => Promise<Awaited<ReturnType<typeof evaluateHalalExecution>>>;

class AgentRegistry {
  private agents: Map<AgentType, BaseAgent> = new Map();
  private readonly linkedOpportunityGate: LinkedOpportunityGate;

  constructor(linkedOpportunityGate: LinkedOpportunityGate = evaluateHalalExecution) {
    this.linkedOpportunityGate = linkedOpportunityGate;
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
      ? request.input as Record<string, unknown>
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

    let verdict: Awaited<ReturnType<typeof evaluateHalalExecution>>;
    try {
      verdict = await this.linkedOpportunityGate({
        objective: request.action,
        description: nonBlankString(input.description),
        category: nonBlankString(input.marketCategory) ?? nonBlankString(input.category),
        businessModel: nonBlankString(input.businessModel),
        monetizationMethod: nonBlankString(input.monetizationPreference)
          ?? nonBlankString(input.monetizationMethod),
        opportunityId,
      });
    } catch (error) {
      // Any unexpected failure in the authoritative linked-opportunity gate
      // is a dependency failure, never a normal review outcome or permission
      // to continue to agent/provider execution.
      return {
        success: false,
        output: {},
        reasoning: `Linked opportunity safety verification failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
        evidenceType: 'AI_INFERENCE',
        error: 'HALAL_REVIEW_REQUIRED',
        safetyCheckUnavailable: true,
        executionTime: 0,
      };
    }

    if (verdict.allowed) return null;
    return {
      success: false,
      output: {},
      reasoning: verdict.reasons.join('; ') || 'Linked opportunity requires human review.',
      evidenceType: 'AI_INFERENCE',
      error: verdict.status === 'NOT_ALLOWED' ? 'HALAL_NOT_ALLOWED' : 'HALAL_REVIEW_REQUIRED',
      ...(verdict.lookupFailed ? { safetyCheckUnavailable: true } : {}),
      executionTime: 0,
    };
  }

  async executeAgent(request: AgentRequest): Promise<AgentResult> {
    // Final defence-in-depth gate: it must run before agent.execute/provider access.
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

export function createAgentRegistry(linkedOpportunityGate: LinkedOpportunityGate = evaluateHalalExecution): {
  executeAgent: (request: AgentRequest) => Promise<AgentResult>;
  getAgent: (type: AgentType) => BaseAgent | undefined;
  getAllAgents: () => BaseAgent[];
  getAgentById: (id: string) => BaseAgent | undefined;
} {
  const registry = new AgentRegistry(linkedOpportunityGate);
  return {
    executeAgent: registry.executeAgent.bind(registry),
    getAgent: registry.getAgent.bind(registry),
    getAllAgents: registry.getAllAgents.bind(registry),
    getAgentById: registry.getAgentById.bind(registry),
  };
}

export const agentRegistry = new AgentRegistry();