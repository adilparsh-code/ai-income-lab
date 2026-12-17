import { screenForHalalCompliance } from '@/lib/halal-filter';
import { halalContentHash } from '@/lib/halal-review';
import { db } from '@/lib/db';

export type HalalExecutionDecision =
  | { allowed: true; status: 'HALAL'; reasons: string[] }
  | { allowed: false; status: 'NOT_ALLOWED' | 'REVIEW_REQUIRED'; reasons: string[]; lookupFailed?: boolean };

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
  /** Optional deterministic test seam for exact-content human clearance. */
  lookupClearance?: (id: string, contentHash: string) => Promise<boolean>;
}

export interface OpportunitySafetyRecord {
  id: string;
  title: string;
  problemSolved: string;
  targetAudience?: string;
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
              targetAudience: true,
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
        lookupFailed: true,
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

  // Screen persisted opportunity fields independently from caller overrides.
  // Overrides may add context, but must never erase risk already stored on the linked record.
  const screeningInputs = opportunity
    ? [
        {
          description: [input.description, opportunity.problemSolved, opportunity.targetAudience, opportunity.title].filter(Boolean).join(' '),
          category: opportunity.category,
          businessModel: opportunity.businessModel,
          monetizationMethod: opportunity.monetizationMethod,
          extraText: input.extraText,
        },
        {
          description: input.description ?? '',
          category: input.category ?? '',
          businessModel: input.businessModel ?? '',
          monetizationMethod: input.monetizationMethod ?? '',
          extraText: input.extraText ?? '',
        },
      ]
    : [{
        description: input.description ?? '',
        category: input.category ?? '',
        businessModel: input.businessModel ?? '',
        monetizationMethod: input.monetizationMethod ?? '',
        extraText: input.extraText ?? '',
      }];

  for (const [index, screeningInput] of screeningInputs.entries()) {
    const result = screenForHalalCompliance(
      input.objective,
      screeningInput.description,
      screeningInput.category,
      screeningInput.businessModel,
      screeningInput.monetizationMethod,
      screeningInput.extraText ?? '',
    );
    reasons.push(...result.reasons);

    if (result.status === 'NOT_ALLOWED') {
      return { allowed: false, status: 'NOT_ALLOWED', reasons };
    }
    if (result.status === 'REVIEW_REQUIRED') {
      // Only the persisted-record pass may use an audited clearance, and only
      // for the exact content hash reviewed by a human. Caller overrides never
      // inherit that clearance.
      if (index === 0 && opportunity && input.opportunityId) {
        try {
          const contentHash = halalContentHash({
            title: opportunity.title,
            problemSolved: opportunity.problemSolved,
            category: opportunity.category,
            businessModel: opportunity.businessModel,
            monetizationMethod: opportunity.monetizationMethod,
            targetAudience: opportunity.targetAudience ?? '',
          });
          const cleared = input.lookupClearance
            ? await input.lookupClearance(input.opportunityId, contentHash)
            : Boolean(await db.halalReview.findFirst({
                where: { opportunityId: input.opportunityId, toStatus: 'HALAL', contentHash },
                select: { id: true },
              }));
          if (cleared) continue;
        } catch {
          return {
            allowed: false,
            status: 'REVIEW_REQUIRED',
            lookupFailed: true,
            reasons: ['Human clearance could not be verified; execution is held.'],
          };
        }
      }
      return { allowed: false, status: 'REVIEW_REQUIRED', reasons };
    }
  }
  return { allowed: true, status: 'HALAL', reasons };
}
