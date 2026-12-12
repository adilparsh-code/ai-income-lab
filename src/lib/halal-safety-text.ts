/**
 * Extract bounded, explicitly allowlisted safety context from agent requests.
 * Unknown objects and arbitrary nested values are intentionally ignored.
 */
const SAFETY_SCALAR_FIELDS = [
  'objective', 'researchObjective', 'validationObjective', 'productObjective',
  'analyticsObjective', 'analysisObjective', 'businessObjective', 'customerProblem',
  'problemSolved', 'targetAudience', 'preferredPlatform', 'budgetConstraints',
  'monetizationPreference', 'monetizationMethod', 'category', 'businessModel',
  'description', 'action', 'title', 'name', 'geography', 'marketCategory',
  'analysisScope', 'preferredValidationMethod',
] as const;

const SAFETY_ARRAY_FIELDS = [
  'constraints', 'validationConstraints', 'keyAssumptions', 'halalRequirements',
  'risks', 'assumptions', 'requirements', 'goals', 'useCases', 'successCriteria',
  'failureCriteria', 'evidenceRequirements',
] as const;

const MAX_FIELD_LENGTH = 2_000;
const MAX_ARRAY_ITEMS = 20;
const MAX_TOTAL_LENGTH = 12_000;

function boundedString(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, MAX_FIELD_LENGTH) : '';
}

/** Returns only labelled scalar and string-array safety inputs. */
export function extractHalalSafetyText(input: unknown): string {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return '';
  const record = input as Record<string, unknown>;
  const parts: string[] = [];

  for (const field of SAFETY_SCALAR_FIELDS) {
    const value = boundedString(record[field]);
    if (value) parts.push(`${field}: ${value}`);
  }

  for (const field of SAFETY_ARRAY_FIELDS) {
    const value = record[field];
    if (!Array.isArray(value)) continue;
    const items = value.slice(0, MAX_ARRAY_ITEMS)
      .map(boundedString)
      .filter(Boolean);
    if (items.length) parts.push(`${field}: ${items.join('; ')}`);
  }

  return parts.join('\n').slice(0, MAX_TOTAL_LENGTH);
}
