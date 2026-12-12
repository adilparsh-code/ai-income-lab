import { screenForHalalCompliance } from '@/lib/halal-filter';
import type { AgentRequest } from './types';

const SCALAR_FIELDS = [
  'action', 'objective', 'researchObjective', 'validationObjective',
  'productObjective', 'analyticsObjective', 'analysisObjective', 'description',
  'title', 'targetAudience', 'customerProblem', 'problemSolved',
  'preferredPlatform', 'budgetConstraints', 'businessModel',
  'monetizationPreference', 'monetizationMethod', 'category', 'decisionScope',
  'preferredValidationMethod', 'geography', 'marketCategory',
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

const INPUT_LIMIT_REASONS = ['Safety screening input exceeded the bounded inspection budget. Human review is required.'];

function collectScreeningText(input: Record<string, unknown>): { text: string; category: string; truncated: boolean } {
  const values: string[] = [];
  let total = 0;
  let truncated = false;
  const categoryValue = typeof input.marketCategory === 'string' ? input.marketCategory.trim() : '';
  const append = (value: unknown) => {
    if (typeof value !== 'string') return;
    const trimmed = value.trim();
    if (!trimmed) return;
    if (trimmed.length > MAX_VALUE_LENGTH || values.length >= MAX_VALUES || total >= MAX_TOTAL_LENGTH) {
      truncated = true;
      return;
    }
    const bounded = trimmed.slice(0, MAX_TOTAL_LENGTH - total);
    if (bounded.length !== trimmed.length) truncated = true;
    if (!bounded) return;
    values.push(bounded);
    total += bounded.length;
  };

  for (const key of SCALAR_FIELDS) append(input[key]);
  for (const key of ARRAY_FIELDS) {
    const field = input[key];
    if (!Array.isArray(field)) continue;
    for (let index = 0; index < field.length; index += 1) {
      if (typeof field[index] !== 'string') {
        truncated = true;
        break;
      }
      append(field[index]);
      if (values.length >= MAX_VALUES || total >= MAX_TOTAL_LENGTH) {
        if (field.slice(index + 1).some((remaining) => typeof remaining === 'string' && remaining.trim().length > 0)) truncated = true;
        break;
      }
    }
  }
  return { text: values.join(' '), category: categoryValue, truncated };
}

/** Deterministic, bounded allowlist extraction. Arbitrary nested objects are never stringified. */
export function screenAgentRequest(request: AgentRequest): AgentSafetyDecision {
  const collected = collectScreeningText({
    ...request.input,
    action: request.action,
  });
  if (collected.truncated) return { status: 'REVIEW_REQUIRED', reasons: INPUT_LIMIT_REASONS };
  const text = collected.text;
  const result = screenForHalalCompliance(
    text,
    '',
    collected.category || 'Digital Products',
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
