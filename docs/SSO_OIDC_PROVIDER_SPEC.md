# SSO-1A — AI Income Lab OIDC Identity Provider Specification

Status: DESIGN ONLY — no runtime implementation in this milestone.
Repository: `adilparsh-code/ai-income-lab`
Baseline branch: `main`
Design branch: `docs/sso-1a-oidc-architecture`

## 1. Purpose and non-goals

Add a narrowly scoped OpenID Connect (OIDC) identity-provider capability for the existing single operator account, so the separately deployed AIAgent application can authenticate the same human identity without sharing passwords, cookies, database sessions, or signing secrets.

This is NOT a migration of AI Income Lab authentication into a general-purpose user directory. Existing local admin login remains available and is the authority for authenticating the one operator. No public signup, arbitrary client self-registration, role provisioning, or general OAuth authorization platform is in scope.

## 2. Existing authentication that must remain unchanged

The current application uses:
- `ADMIN_EMAIL` and `ADMIN_PASSWORD_HASH` (scrypt) for the single configured admin identity.
- Existing fail-closed credential verification, account lockout/rate limiting, security audit events and `ADMIN_DISABLED` kill switch.
- `AdminSession` database rows with opaque random browser cookie tokens; only a keyed HMAC fingerprint is persisted.
- `aill_admin_session` cookie and existing session TTL/revocation semantics.

The OIDC provider must be an additive module and must not replace or weaken these paths. It must not reinterpret the existing admin session cookie as an OIDC token.

## 3. Protocol profile

Use OpenID Connect Authorization Code Flow with PKCE (S256), over HTTPS only.

Required endpoints:
- Discovery: `/.well-known/openid-configuration`
- Authorization: `/api/oidc/authorize`
- Token: `/api/oidc/token`
- JWKS: `/api/oidc/jwks`
- UserInfo: `/api/oidc/userinfo` (only if needed by client; minimal claims)

Issuer is a single canonical HTTPS origin configured server-side. It must match exactly in discovery metadata, ID-token `iss`, and client configuration. Never derive issuer or callback destinations from untrusted Host / X-Forwarded-* headers.

Advertise only implemented algorithms and flows. ID tokens are signed asymmetrically (initial proposal: RS256 with a managed RSA key pair); private signing material stays server-side and never enters the database as plaintext, logs, JSON responses, or client bundles. JWKS publishes only public keys with `kid`, `kty`, `use`, `alg`, and required public parameters. Key rotation must support overlap: publish old public key until all tokens signed by it have expired plus clock skew.

## 4. Client registration and trust boundary

Initial deployment allows exactly one pre-registered confidential web client representing AIAgent:
- Immutable client ID; client secret stored only as a server-side secret/hash according to the chosen confidential-client authentication mechanism.
- Exact registered redirect URI(s), no wildcard, prefix, substring, dynamic host, or open redirect matching.
- Explicit allowlisted scopes: `openid email profile` (reduce claims to the minimum actually needed).
- Explicit allowed response type `code` and grant type `authorization_code`.
- PKCE S256 required even for the confidential client.
- Client authentication at token endpoint (e.g. client_secret_post is not preferred; choose client_secret_basic or private_key_jwt after deployment constraints review).
- No dynamic client registration.

Client configuration changes are operator-controlled and audited. Client ID is not a secret; client credentials are.

## 5. Authorization transaction

Before redirecting:
1. Resolve the existing `aill_admin_session` server-side and require a live, non-disabled admin.
2. Require `response_type=code`, exact client ID, exact registered redirect URI, valid scope including `openid`, `code_challenge_method=S256`, bounded valid code challenge, and bounded state.
3. Require nonce for OIDC requests.
4. Create a cryptographically random, single-use authorization transaction bound to client ID, redirect URI, scope, state, nonce, PKCE challenge, subject, creation time, and short expiry.
5. Require explicit operator consent/approval for the initial relying party; persist the approval decision or use a narrowly documented one-client trusted-client policy. Never silently authorize an arbitrary client.
6. Return code only to the exact registered redirect URI; state is returned unchanged.

Authorization codes are opaque, high-entropy, single-use, short-lived (target 60–120 seconds), and stored only as a one-way hash. They are atomically consumed at exchange. Bind every code to the client, redirect URI, PKCE challenge, subject, nonce and issued-at time. Failed or replayed exchange must not issue tokens.

## 6. Token endpoint and ID token validation contract

The token endpoint accepts only the registered client, authorization_code grant, matching redirect URI, valid client authentication, live unconsumed code, and matching PKCE verifier (S256). Reject duplicate parameters, unexpected grant types, malformed inputs, excessive body size, and unsupported content types.

ID token requirements:
- Asymmetric signature using current configured signing key and `kid`.
- `iss`: exact canonical issuer.
- `sub`: opaque, stable, non-email identifier for the configured operator; never derive it from email.
- `aud`: exact client ID (or correctly formed audience array if multiple audiences are ever introduced).
- `iat`, `exp`: bounded lifetime (target 5 minutes); strict clock-skew tolerance.
- `nonce`: exact original request nonce.
- `auth_time`: time of original local admin authentication, when available.
- `amr` / `acr`: truthful assurance only. Local password login must not be reported as MFA. OIDC issuance must not claim MFA merely because AIAgent can enforce its own TOTP.
- Do not include AIAgent roles, permissions, tenant data, user IDs, or sensitive internal claims.

Access tokens: prefer opaque, short-lived bearer tokens whose hashes are stored and whose audience/scope are checked server-side. Do not make ID tokens usable as API access tokens. Refresh tokens are out of scope for first integration; no long-lived token until rotation, reuse detection, revocation and client binding are designed.

## 7. Subject and account lifecycle

Use an explicitly configured stable opaque subject for the single operator. It must not be the email address, be regenerated on routine email change, or be shared across unrelated issuers. Document a controlled subject-rotation/recovery process before launch.

Identity-provider availability is not identity validity: every new authorization requires a live local AdminSession and `ADMIN_DISABLED` must immediately prevent new grants. Logout, local password change, credential compromise, account disable, client credential rotation, and signing-key compromise require documented revocation/rotation procedures. Provider session and AIAgent session remain separate.

## 8. Logout semantics

OIDC RP-initiated logout is a separate endpoint/feature and is not required for first release unless fully specified. Initial release should use short-lived access tokens and explicit client-local logout; local AI Income Lab logout must revoke the AdminSession but must not pretend it has synchronously destroyed all AIAgent cookies. A later back-channel logout may be added with signed logout tokens, audience/event validation, replay protection and session mapping.

## 9. Abuse prevention, audit and privacy

Apply bounded request bodies, IP/client rate limits, generic token errors, strict parsing, secure response headers and no-store caching to authorization/token/userinfo responses. Use HTTPS, HttpOnly/Secure/SameSite cookie policy for local login, CSRF protection for consent and state-changing actions, and exact origin checks where browser requests are involved.

Audit only safe metadata: event type, client ID, opaque subject reference, timestamps, outcome, correlation ID and reason category. Never log passwords, cookies, raw authorization codes, PKCE verifiers, client secrets, private keys, access/refresh tokens, or full claims. Retention and data minimization must be documented.

## 10. Persistence proposal — design only

Do not add models until implementation review. Likely additive records:
- OIDC client registration (client ID, credential verifier/reference, redirect allowlist, scopes, status, created/rotated metadata).
- Authorization code (hashed code, client ID, redirect URI, subject, PKCE challenge, nonce, scope, expiry, consumed-at).
- Access-token record (hashed opaque token, client ID, subject, scopes, expiry, revoked-at).
- Consent record (client ID, subject, scopes, granted-at, revoked-at), if consent is persisted.
- Signing-key metadata / key reference (public JWKS metadata and KMS/secret-store reference only; private key is not stored in application DB).

Every model requires indexes, unique constraints, transactional one-time consumption, bounded TTL cleanup, and a migration that is additive and rollback-aware. The existing AdminSession remains independent.

## 11. Operational configuration — names are proposals, not active variables

- `OIDC_ISSUER`: exact canonical HTTPS issuer origin.
- `OIDC_AIA_CLIENT_ID`: fixed AIAgent client ID.
- `OIDC_AIA_CLIENT_SECRET` or key-based client-auth material: server-side only.
- `OIDC_SIGNING_KEY_REF`: secret manager/KMS reference; no inline production private key.
- `OIDC_SUBJECT_ID`: stable opaque operator subject; treat as identity-critical.
- `OIDC_ALLOWED_REDIRECT_URIS`: exact environment-specific list; validate at boot.

No secrets or live environment values were read or changed in SSO-1A.

## 12. Rollout and rollback

1. Implement behind a default-OFF feature flag in a dedicated branch.
2. Generate/register isolated non-production client and signing keys.
3. Validate discovery/JWKS, authorization, PKCE, nonce, token signature, expiry, replay and negative cases in staging.
4. AIAgent initially offers a separate “Continue with AI Income Lab” option; local email/password login remains available.
5. Enable for one operator and one registered client only.
6. Monitor security events; no production enablement until explicit operator approval.
7. Rollback by disabling provider flag and revoking all outstanding OIDC grants/tokens. Existing AdminSession login remains functional.

## 13. Acceptance criteria for implementation

- Existing local admin login/session tests unchanged and passing.
- No public signup or dynamic client registration introduced in AI Income Lab.
- Wrong client, redirect URI, PKCE verifier, state/nonce, issuer, audience, signature, expiry and reused code are rejected.
- Authorization requires a valid existing AdminSession and rejects `ADMIN_DISABLED`.
- No role or authorization grants flow from provider claims.
- Tokens/codes/secrets are never logged or persisted in plaintext.
- Key rotation and revocation behavior tested.
- No production secrets, database settings, or deployment config modified.
- Security review and staging evidence completed before production enablement.

## 14. Open decisions before implementation

1. Confirm canonical production and staging origins for both applications; do not infer from repository names or preview URLs.
2. Select signing-key custody (Vercel encrypted env secret vs external KMS) and rotation procedure.
3. Select confidential-client authentication method supported by deployment/runtime.
4. Decide whether operator consent is interactive or whether a documented single-client trusted relationship is acceptable.
5. Decide stable opaque subject provisioning/backup/recovery.
6. Decide whether AIAgent's TOTP policy should be enforced on every federated login (recommended: yes whenever that user's TOTP is enabled).
7. Agree short access-token lifetime and logout/revocation expectations.

Until these are decided, no runtime provider implementation is authorized by this spec.
