import { screenForHalalCompliance } from '@/lib/halal-filter';
import { db } from '@/lib/db';

export type HalalExecutionDecision =
  | { allowed: true; status: 'HALAL'; reasons: string[] }
  | { allowed: false; status: 'NOT_ALLOWED' | 'REVIEW_REQUIRED'; reasons: string[] };

export interface HalalExecutionInput {
  objective: string;
  description?: string;
  category?: string;
  businessModel?: string;
  monetizationMethod?: string;
  extraText?: string;
  opportunityId?: string;
  /** Optional deterministic test seam; production callers use the real Prisma lookup. */
  lookupOpportunity?: (id: string) => Promise<OpportunitySafetyRecord | null>;
}

export interface OpportunitySafetyRecord {
  id: string;
  title: string;
  problemSolved: string;
  category: string;
  businessModel: string;
  monetizationMethod: string;
  halalStatus: string;
}

/**
 * Authoritative pre-execution gate shared by non-JobRunner entry points.
 * A linked opportunity must exist and carry an explicit known verdict.
 * An unknown verdict or read failure is held for human review (fail-closed).
 */
export async function evaluateHalalExecution(
  input: HalalExecutionInput,
): Promise<HalalExecutionDecision> {
  const reasons: string[] = [];
  let opportunity: OpportunitySafetyRecord | null = null;
  if (input.opportunityId) {
    try {
      opportunity = input.lookupOpportunity
        ? await input.lookupOpportunity(input.opportunityId)
        : await db.opportunity.findUnique({
            where: { id: input.opportunityId },
            select: {
              id: true,
              title: true,
              problemSolved: true,
              category: true,
              businessModel: true,
              monetizationMethod: true,
              halalStatus: true,
            },
          });
    } catch {
      return {
        allowed: false,
        status: 'REVIEW_REQUIRED',
        reasons: ['Opportunity safety record could not be verified; execution is held.'],
      };
    }
    if (!opportunity) {
      return {
        allowed: false,
        status: 'REVIEW_REQUIRED',
        reasons: ['Linked opportunity was not found; execution is held.'],
      };
    }
    if (!['HALAL', 'REVIEW_REQUIRED', 'NOT_ALLOWED'].includes(opportunity.halalStatus)) {
      return {
        allowed: false,
        status: 'REVIEW_REQUIRED',
        reasons: ['Linked opportunity has no recognized halal verdict; execution is held.'],
      };
    }
    if (opportunity.halalStatus === 'NOT_ALLOWED') {
      return {
        allowed: false,
        status: 'NOT_ALLOWED',
        reasons: ['Linked opportunity is marked NOT_ALLOWED.'],
      };
    }
    if (opportunity.halalStatus === 'REVIEW_REQUIRED') {
      return {
        allowed: false,
        status: 'REVIEW_REQUIRED',
        reasons: ['Linked opportunity requires human review.'],
      };
    }
  }

  const result = screenForHalalCompliance(
    input.objective,
    [input.description, opportunity?.problemSolved, opportunity?.title].filter(Boolean).join(' '),
    input.category ?? opportunity?.category ?? '',
    input.businessModel ?? opportunity?.businessModel ?? '',
    input.monetizationMethod ?? opportunity?.monetizationMethod ?? '',
    input.extraText ?? '',
  );
  reasons.push(...result.reasons);

  if (result.status === 'NOT_ALLOWED') {
    return { allowed: false, status: 'NOT_ALLOWED', reasons };
  }
  if (result.status === 'REVIEW_REQUIRED') {
    return { allowed: false, status: 'REVIEW_REQUIRED', reasons };
  }
  return { allowed: true, status: 'HALAL', reasons };
}
