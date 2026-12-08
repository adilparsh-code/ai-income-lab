import { screenForHalalCompliance } from '@/lib/halal-filter';
import type { AgentRequest } from './types';

const SCALAR_FIELDS = [
  'action', 'objective', 'researchObjective', 'validationObjective',
  'productObjective', 'analyticsObjective', 'analysisObjective', 'description',
  'title', 'targetAudience', 'customerProblem', 'problemSolved',
  'preferredPlatform', 'budgetConstraints', 'businessModel',
  'monetizationPreference', 'monetizationMethod', 'category', 'decisionScope',
  'preferredValidationMethod',
] as const;

const ARRAY_FIELDS = [
  'constraints', 'validationConstraints', 'keyAssumptions', 'halalRequirements',
] as const;

const MAX_VALUE_LENGTH = 2_000;
const MAX_VALUES = 40;
const MAX_TOTAL_LENGTH = 12_000;

export type AgentSafetyDecision =
  | { status: 'HALAL'; reasons: string[] }
  | { status: 'NOT_ALLOWED' | 'REVIEW_REQUIRED'; reasons: string[] };

function collectScreeningText(input: Record<string, unknown>): string {
  const values: string[] = [];
  let total = 0;
  const append = (value: unknown) => {
    if (values.length >= MAX_VALUES || total >= MAX_TOTAL_LENGTH) return;
    if (typeof value !== 'string') return;
    const normalized = value.trim().slice(0, MAX_VALUE_LENGTH);
    if (!normalized) return;
    const bounded = normalized.slice(0, MAX_TOTAL_LENGTH - total);
    if (!bounded) return;
    values.push(bounded);
    total += bounded.length;
  };

  for (const key of SCALAR_FIELDS) append(input[key]);
  for (const key of ARRAY_FIELDS) {
    const field = input[key];
    if (!Array.isArray(field)) continue;
    for (const item of field) {
      append(item);
      if (values.length >= MAX_VALUES || total >= MAX_TOTAL_LENGTH) break;
    }
  }
  return values.join(' ');
}

/** Deterministic, bounded allowlist extraction. Arbitrary nested objects are never stringified. */
export function screenAgentRequest(request: AgentRequest): AgentSafetyDecision {
  const text = collectScreeningText({
    ...request.input,
    action: request.action,
  });
  const result = screenForHalalCompliance(
    text,
    '',
    'Digital Products',
    'Direct Sales',
    'ONE_TIME_PURCHASE',
  );
  return { status: result.status, reasons: result.reasons };
}

/** Same bounded allowlist used by AgentRegistry, for the Job Runner's pre-dispatch gate. */
export function screenAgentPayload(input: Record<string, unknown>): AgentSafetyDecision {
  const request: AgentRequest = { agentType: 'research', action: '', input };
  return screenAgentRequest(request);
}
