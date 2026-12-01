import { BaseAgent } from './base-agent';
import { AgentType, AgentRequest, AgentResult } from './types';
import { ResearchAgent } from './research-agent';
import { ValidationAgent } from './validation-agent';
import { ProductAgent } from './product-agent';
import { AnalyticsAgent } from './analytics-agent';
import { BusinessManagerAgent } from './business-manager-agent';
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

  private async evaluateExecutionGate(request: AgentRequest): Promise<AgentResult | null> {
      // Defense-in-depth: registry is the final common boundary before agent.execute().
      // HTTP, pipeline, and internal callers cannot bypass this check.
      const input = request.input as Record<string, unknown>;
      const objective = [
        request.action,
        ...Object.values(input).filter((value): value is string => typeof value === 'string'),
      ].join(' ').slice(0, 12_000);
      const opportunityId = request.opportunityId
        ?? (typeof input.opportunityId === 'string' ? input.opportunityId : undefined);
      const safetyInput = {
        objective,
        description: [
          input.customerProblem,
          input.problemSolved,
          input.productObjective,
          input.validationObjective,
          input.analyticsObjective,
          input.analysisObjective,
          input.researchObjective,
          input.objective,
        ].filter((value): value is string => typeof value === 'string').join(' '),
        category: typeof input.category === 'string' ? input.category : '',
        businessModel: typeof input.businessModel === 'string' ? input.businessModel : '',
        monetizationMethod: typeof input.monetizationPreference === 'string'
          ? input.monetizationPreference
          : typeof input.monetizationMethod === 'string' ? input.monetizationMethod : '',
        extraText: Array.isArray(input.halalRequirements)
          ? input.halalRequirements.filter((value): value is string => typeof value === 'string').join(' ')
          : '',
        opportunityId,
      };
      const gate = await evaluateHalalExecution(safetyInput);
      if (!gate.allowed) {
        const blocked = gate.status === 'NOT_ALLOWED';
        return {
          success: false,
          output: {},
          reasoning: blocked
            ? 'Execution blocked by centralized halal compliance screening; no agent or AI provider was invoked.'
            : 'Execution held for qualified human review; no agent or AI provider was invoked.',
          evidenceType: 'AI_INFERENCE',
          error: blocked ? 'HALAL_NOT_ALLOWED' : 'HALAL_REVIEW_REQUIRED',
          executionTime: 0,
        };
      }
  
      return null;
  }

  async executeAgent(request: AgentRequest): Promise<AgentResult> {
    const gateResult = await this.evaluateExecutionGate(request);
    if (gateResult) return gateResult;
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