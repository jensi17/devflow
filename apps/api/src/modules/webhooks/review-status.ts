export type ReviewState = 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED';
export type OverallReviewStatus = ReviewState | 'NONE';

/**
 * Turns individual reviews into the one status shown on a pull request.
 *
 * GitHub's own rules: each reviewer counts once (their latest decision), a later plain comment
 * does not cancel an earlier approval or change request, and a dismissed review is removed before
 * this runs. Any outstanding change request wins over approvals.
 */
export function computeReviewStatus(
  reviews: { state: OverallReviewStatus; reviewerLogin: string; submittedAt: Date }[],
): OverallReviewStatus {
  const latestDecision = new Map<string, ReviewState>();
  const ordered = [...reviews].sort((a, b) => a.submittedAt.getTime() - b.submittedAt.getTime());
  for (const r of ordered) {
    if (r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED') {
      latestDecision.set(r.reviewerLogin, r.state);
    }
  }
  const decisions = [...latestDecision.values()];
  if (decisions.includes('CHANGES_REQUESTED')) return 'CHANGES_REQUESTED';
  if (decisions.includes('APPROVED')) return 'APPROVED';
  return reviews.some((r) => r.state === 'COMMENTED') ? 'COMMENTED' : 'NONE';
}
