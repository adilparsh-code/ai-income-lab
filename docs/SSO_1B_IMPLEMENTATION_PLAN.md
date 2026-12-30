# SSO-1B — Implementation Readiness & Provider Foundation Plan

Status: implementation branch opened; implementation remains fail-closed until the blocking deployment and key-custody decisions are supplied.
Branches:
- AI Income Lab: `feat/sso-1b-provider-foundation`
- AIAgent: `feat/sso-1b-client-foundation`

## Verified repository baseline

### AI Income Lab
- Main currently uses Next.js 16.4.3, React 19.2.8, Node >=22.18.0, Prisma packages on the 7.10 / 8.0-rc line.
- Existing single-admin identity is environment-backed; there is no user directory.
- `src/lib/agency/admin-auth.ts` provides `adminDisabled()`, `resolveAdminSession()`, durable AdminSession validation, HMAC-fingerprinted opaque session tokens, and fail-closed database behavior.
- `src/lib/agency/session-guard.ts` exposes `currentAdminSession()` and cookie `aill_admin_session`.
- Existing login and admin routes must remain unchanged. Provider authorization must call the existing live-session resolver and must respect ADMIN_DISABLED.
- Prisma schema already has AdminSession and must be extended additively only.

### AIAgent
- Main currently uses Next.js 14.2.5, React 18.3.1, Prisma 5.22.0, Vitest 2.0.5.
- `User` holds local role/status. `Session` persists SHA-256 token hashes and issues `ail_session`.
- `src/lib/server/totp-service.ts` verifies the user's active TOTP or one-time recovery code.
- Existing `src/lib/server/preauth.ts` is process-local memory. Do NOT use it for OIDC pre-auth in a multi-instance deployment.
- Existing session issuance is `createSession(userId)` + `setSessionCookie(...)`; it must occur only after federated identity mapping, ACTIVE status, and local TOTP if enabled.

## Security decisions locked for implementation
1. OIDC is default OFF. Missing/invalid config makes OIDC unavailable; local login remains fully functional.
2. Identity mapping key is exact `(issuer, subject)`; no email-only auto-linking.
3. No JIT provisioning in release one; no provider role/tenant claims.
4. AIAgent local TOTP remains mandatory whenever the mapped user has TOTP enabled. No `ail_session` before TOTP/recovery verification.
5. All authorization codes, state/nonce transactions, pre-auth challenges and opaque access tokens are one-time/short-lived and durably stored with hashes only.
6. Provider authorization requires current `aill_admin_session`; `ADMIN_DISABLED` denies issuance.
7. No production secrets, issuer URLs, callback URLs, env values, or production deployments are read/changed by this work.

## Required ordered implementation slices

### SSO-1B-P — AI Income Lab provider
P1. Add provider config parser/validator (default-off), strict canonical HTTPS issuer validation, exact client/redirect allowlist; no Host-derived issuer.
P2. Add additive Prisma models and migration for client registration, hashed authorization codes, hashed opaque access tokens and consent/audit references. Store no signing private key in DB.
P3. Add cryptographic boundary using maintained JOSE/OIDC primitives compatible with current Node runtime; pin dependency only after lockfile/security review. No hand-written JWT/JWS/JWK.
P4. Implement discovery and JWKS read-only endpoints only when configured with valid public metadata; otherwise return generic unavailable.
P5. Implement authorize endpoint requiring live admin session, exact client and redirect, response_type=code, openid scope, PKCE S256, nonce, bounded state and approved consent.
P6. Implement token endpoint: confidential client authentication, exact redirect, one-time atomic code consumption, PKCE verification, short-lived signed ID token with exact iss/sub/aud/iat/exp/nonce; no roles; opaque access tokens only if an API consumer is actually needed.
P7. Tests for default-off, ADMIN_DISABLED, missing/expired session, bad client/redirect, state/nonce/PKCE, expiry, replay, key rotation, no secret leakage, and preserved legacy login.

### SSO-1B-RP — AIAgent relying party (after provider contract is executable)
R1. Add approved OIDC client library suitable for Next 14/Node and a feature-off config.
R2. Add FederatedIdentity unique issuer+subject relation and a durable, hashed, single-use OIDC transaction/pre-auth model. Exact schema to be reviewed against current migrations before edit.
R3. Add explicit account-link ceremony requiring an existing authenticated AIAgent user (or a deliberately chosen audited admin process). No email match linking.
R4. Validate discovery issuer, state, nonce, PKCE, signature, alg allowlist, kid/JWKS, aud/azp, exp/iat, subject and callback replay.
R5. For linked TOTP users, use a durable pre-auth challenge and existing `verifySecondFactorForLogin`; only then call `createSession` and set `ail_session`.
R6. Roles/status/resource ownership always read from local AIAgent database. Local logout stays local; no global-logout claim.
R7. Tests cover all protocol negatives, TOTP-before-session, recovery-code reuse, role isolation, disabled users/links, email collisions, local-login regression and cross-tenant ownership.

## Blocking deployment inputs — do not guess
- Canonical HTTPS origin for AI Income Lab production and isolated staging.
- Canonical HTTPS origin for AIAgent production and isolated staging.
- Signing key custody/rotation: external KMS or approved encrypted secret reference.
- Confidential client authentication choice: client_secret_basic or private_key_jwt.
- Account-link UX/authorization and explicit single-client consent policy.
- Durable shared storage confirmed for multi-instance AIAgent pre-auth / OIDC transactions.

## Explicit non-goals
No merging of SSO-1A PRs by this branch, no production enablement, no secret generation in a shared environment, no schema migration applied to any live DB, no automatic user creation, no global logout, no role synchronization, and no change to existing login/session code paths.

## Gate to proceed
Start implementation after the canonical non-production origins and signing-key custody decision are confirmed. All code remains behind `OIDC_ENABLED=false` by default; no production enablement without operator approval and security review.
