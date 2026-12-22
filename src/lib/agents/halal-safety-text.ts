import { screenForHalalCompliance } from '@/lib/halal-filter';
import type { AgentRequest } from './types';

const SCALAR_FIELDS = [
  'action', 'objective', 'researchObjective', 'validationObjective',
  'productObjective', 'analyticsObjective', 'analysisObjective', 'description',
  'title', 'targetAudience', 'customerProblem', 'problemSolved',
  'preferredPlatform', 'budgetConstraints', 'businessModel',
  'monetizationPreference', 'monetizationMethod', 'decisionScope',
  'preferredValidationMethod', 'geography',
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
  categories: string[];
  reviewRequired: boolean;
}

function collectScreeningText(input: Record<string, unknown>): CollectedScreeningText {
  const values: string[] = [];
  let total = 0;
  let valueCount = 0;
  let reviewRequired = false;
  const categories: string[] = [];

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

  // Treat both aliases as independent claims. A benign marketCategory must
  // never mask a risky category (or vice versa).
  for (const field of ['marketCategory', 'category'] as const) {
    const value = input[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') {
      reviewRequired = true;
      continue;
    }
    const trimmed = value.trim();
    if (!trimmed) continue;
    append(trimmed);
    categories.push(trimmed);
    if (reviewRequired) break;
  }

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

  return { text: values.join(' '), categories, reviewRequired };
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

  const categories = collected.categories.length > 0
    ? collected.categories
    : ['Digital Products'];

  let reviewReasons: string[] | null = null;
  for (const category of categories) {
    const result = screenForHalalCompliance(
      collected.text,
      '',
      category,
      'Direct Sales',
      'ONE_TIME_PURCHASE',
    );
    // A prohibited category always wins, regardless of alias ordering.
    if (result.status === 'NOT_ALLOWED') {
      return { status: 'NOT_ALLOWED', reasons: result.reasons };
    }
    if (result.status === 'REVIEW_REQUIRED') {
      reviewReasons ??= result.reasons;
    }
  }
  return reviewReasons
    ? { status: 'REVIEW_REQUIRED', reasons: reviewReasons }
    : { status: 'HALAL', reasons: [] };
}

/** Same bounded allowlist used by AgentRegistry and Job Runner. */
export function screenAgentPayload(input: Record<string, unknown>, action = ''): AgentSafetyDecision {
  const request: AgentRequest = { agentType: 'research', action, input };
  return screenAgentRequest(request);
}
