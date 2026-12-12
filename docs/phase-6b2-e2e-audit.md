# Phase 6B.2 — Production Readiness & End-to-End Handoff Audit

Status: IN PROGRESS
Branch: feat/phase-6b2-handoff-e2e-audit
Base: main (7fd28002ed5378d84c6c64761e782b97155657ce)

## Safety boundary
- No production deployment, environment-variable/secret edits, database migrations, production data writes, or live agent/task dispatch.
- Do not merge PR #39 or PR #44 as part of this phase.
- Keep the audit branch isolated; any eventual PR must target main after independent validation.

## Verified baseline
- Phase 6B.1 PR #41 is merged.
- CI run #186 on main SHA 7fd2800 passed validate and ruflo-live.
- Receiver reserves unique idempotency keys before dispatch; concurrent duplicate insert attempts re-read the winner.
- Receiver recomputes eligibility; BLOCKED and REVIEW_REQUIRED paths return before runJob.
- Receiver stores Job Runner result and jobRunId; only SUCCEEDED plus non-null jobRunId is accepted.
- DEGRADED maps to REVIEW_REQUIRED; Job Runner remains execution authority.
- Job Runner finalization catches persistence failures and returns its computed outcome; assess reconciliation rather than assuming durable row success.

## Workstreams
### A. Receiver/Job Runner end-to-end contract
- [ ] Validate receiver state transitions against JobRun durable state, including finalization/update failures.
- [ ] Verify stale ACCEPTED reservation recovery after process interruption.
- [ ] Verify duplicate/replay response reflects original state and never dispatches twice.
- [ ] Verify correlation and idempotency across receiver and Job Runner.
- [ ] Add failure-injection tests for outcome persistence failures and reconciliation.

### B. Halal gate and execution-path coverage
- [ ] PR #39 is open and has unresolved Codex findings; do not merge it.
- [ ] Address bounded extraction of scalar and string-array safety text, including constraints, validationConstraints, keyAssumptions, halalRequirements and product context, in a focused follow-up after safe branch synchronization.
- [ ] Add direct API/Ruflo route/server-action wiring tests, including linked opportunity ID propagation.
- [ ] Assert zero agent/provider calls for NOT_ALLOWED and REVIEW_REQUIRED.

### C. Ruflo runtime boundary
- [ ] Keep PR #44 outbound health verification separate; do not activate production configuration.
- [ ] Distinguish local/integration smoke health from production runtime connectivity.
- [ ] Verify no task dispatch occurs during health checks.

### D. Dependency risk assessment
- [ ] Obtain full current dependency audit JSON / Dependabot advisory details.
- [ ] Triage critical/high findings by direct/transitive status, affected versions, exploitability and fixed versions.
- [ ] Do not run blanket npm audit fix --force.

## Exit criteria
- Contract and state-transition matrix documented with code/test references.
- Regression tests cover failure/replay/zero-dispatch cases.
- Fresh CI green on this branch.
- Independent review findings addressed or explicitly tracked.
- PR remains unmerged pending human review.
