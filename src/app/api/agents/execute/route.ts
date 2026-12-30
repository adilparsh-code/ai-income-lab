import { agentRegistry } from '@/lib/agents/agent-registry';
import { createAgentExecutionHandler } from '@/lib/agents/agent-execution-handler';
import { evaluateHalalExecution } from '@/lib/halal-execution-gate';
import { guardBrowserOrOperator, readJsonBody } from '@/lib/security/guard';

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
