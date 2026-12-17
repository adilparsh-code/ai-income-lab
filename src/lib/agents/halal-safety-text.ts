import { screenForHalalCompliance } from '@/lib/halal-filter';
import type { AgentRequest } from './types';

const SCALAR_FIELDS = [
  'action', 'objective', 'researchObjective', 'validationObjective', 'category',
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

const INPUT_LIMIT_REASONS = [
  'Safety screening input is malformed or exceeded the bounded inspection budget. Human review is required.',
];

interface CollectedScreeningText {
  text: string;
  category: string;
  reviewRequired: boolean;
}

function collectScreeningText(input: Record<string, unknown>): CollectedScreeningText {
  const values: string[] = [];
  let total = 0;
  let valueCount = 0;
  let reviewRequired = false;
  const marketCategory = typeof input.marketCategory === 'string' ? input.marketCategory.trim() : '';
  const categoryAlias = typeof input.category === 'string' ? input.category.trim() : '';
  // These aliases can carry independent policy meaning. Conflicting values
  // are ambiguous and must be held rather than allowing the preferred alias
  // to hide a stricter category supplied through the other field.
  if (marketCategory && categoryAlias && marketCategory.toLowerCase() !== categoryAlias.toLowerCase()) {
    reviewRequired = true;
  }
  const categoryValue = marketCategory || categoryAlias;

  const append = (value: unknown) => {
    if (typeof value !== 'string') {
      reviewRequired = true;
      return;
    }
    const trimmed = value.trim();
    if (!trimmed) return;

    valueCount += 1;
    if (
      trimmed.length > MAX_VALUE_LENGTH
      || valueCount > MAX_VALUES
      || total + trimmed.length > MAX_TOTAL_LENGTH
    ) {
      reviewRequired = true;
      return;
    }

    values.push(trimmed);
    total += trimmed.length;
  };

  for (const field of SCALAR_FIELDS) {
    const value = input[field];
    if (value === undefined || value === null) continue;
    append(value);
    if (reviewRequired) break;
  }

  for (const field of ARRAY_FIELDS) {
    const value = input[field];
    if (value === undefined) continue;
    if (!Array.isArray(value)) {
      reviewRequired = true;
      continue;
    }
    if (value.length > MAX_VALUES) {
      reviewRequired = true;
      continue;
    }
    for (const item of value) {
      append(item);
      if (reviewRequired) break;
    }
    if (reviewRequired) break;
  }

  return { text: values.join(' '), category: categoryValue, reviewRequired };
}

/** Deterministic, bounded allowlist extraction. Unknown nested objects are never stringified. */
export function screenAgentRequest(request: AgentRequest): AgentSafetyDecision {
  if (!request || typeof request !== 'object' || !request.input || typeof request.input !== 'object' || Array.isArray(request.input)) {
    return { status: 'REVIEW_REQUIRED', reasons: INPUT_LIMIT_REASONS };
  }

  const collected = collectScreeningText({
    ...(request.input as Record<string, unknown>),
    action: request.action,
  });
  if (collected.reviewRequired) {
    return { status: 'REVIEW_REQUIRED', reasons: INPUT_LIMIT_REASONS };
  }

  const result = screenForHalalCompliance(
    collected.text,
    '',
    collected.category || 'Digital Products',
    'Direct Sales',
    'ONE_TIME_PURCHASE',
  );
  return { status: result.status, reasons: result.reasons };
}

/** Same bounded allowlist used by AgentRegistry and Job Runner. */
export function screenAgentPayload(input: Record<string, unknown>, action = ''): AgentSafetyDecision {
  const request: AgentRequest = { agentType: 'research', action, input };
  return screenAgentRequest(request);
}
