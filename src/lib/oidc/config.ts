import "server-only";

/**
 * OIDC provider configuration.
 *
 * Intentionally default-off. This module validates only the deployment
 * configuration; it does not issue tokens or change local admin auth.
 */

export interface OidcProviderConfig {
  issuer: string;
  clientId: string;
  redirectUris: readonly string[];
  subject: string;
}

export type OidcProviderConfigResult =
  | { enabled: false; reason: "disabled" | "missing-config" | "invalid-config" }
  | { enabled: true; config: OidcProviderConfig };

type OidcProviderEnv = Readonly<{
  OIDC_ENABLED?: string;
  OIDC_ISSUER?: string;
  OIDC_AIA_CLIENT_ID?: string;
  OIDC_SUBJECT_ID?: string;
  OIDC_ALLOWED_REDIRECT_URIS?: string;
}>;

const MAX_ISSUER_LENGTH = 512;
const MAX_CLIENT_ID_LENGTH = 200;
const MAX_SUBJECT_LENGTH = 200;
const MAX_REDIRECT_URIS = 5;

function processOidcProviderEnv(): OidcProviderEnv {
  // Project only the variables this module consumes. NodeJS.ProcessEnv is an
  // index-signature type and is not structurally compatible with this narrow
  // optional-property interface under the repository's TypeScript settings.
  return {
    OIDC_ENABLED: process.env.OIDC_ENABLED,
    OIDC_ISSUER: process.env.OIDC_ISSUER,
    OIDC_AIA_CLIENT_ID: process.env.OIDC_AIA_CLIENT_ID,
    OIDC_SUBJECT_ID: process.env.OIDC_SUBJECT_ID,
    OIDC_ALLOWED_REDIRECT_URIS: process.env.OIDC_ALLOWED_REDIRECT_URIS,
  };
}

function isTruthy(value: string | undefined): boolean {
  return ["1", "true", "yes", "on"].includes((value ?? "").trim().toLowerCase());
}

/** Accept a canonical origin only; paths, credentials, query, fragment and HTTP are rejected. */
export function parseCanonicalHttpsOrigin(value: string): string | null {
  if (value.length === 0 || value.length > MAX_ISSUER_LENGTH) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.pathname !== "/" && url.pathname !== "") return null;
    if (url.origin !== value.replace(/\/$/, "")) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Exact HTTPS callback URL; no wildcard, credentials, fragment or query. */
export function parseExactRedirectUri(value: string): string | null {
  if (value.length === 0 || value.length > 1024) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search) return null;
    if (url.origin === "null") return null;
    if (value.includes("*")) return null;
    return url.toString() === value ? value : null;
  } catch {
    return null;
  }
}

export function readOidcProviderConfig(
  env: OidcProviderEnv = processOidcProviderEnv(),
): OidcProviderConfigResult {
  if (!isTruthy(env.OIDC_ENABLED)) return { enabled: false, reason: "disabled" };

  const issuerRaw = env.OIDC_ISSUER?.trim() ?? "";
  const clientId = env.OIDC_AIA_CLIENT_ID?.trim() ?? "";
  const subject = env.OIDC_SUBJECT_ID?.trim() ?? "";
  const redirectsRaw = env.OIDC_ALLOWED_REDIRECT_URIS?.trim() ?? "";

  if (!issuerRaw || !clientId || !subject || !redirectsRaw) {
    return { enabled: false, reason: "missing-config" };
  }

  const issuer = parseCanonicalHttpsOrigin(issuerRaw);
  if (!issuer || clientId.length > MAX_CLIENT_ID_LENGTH || subject.length > MAX_SUBJECT_LENGTH) {
    return { enabled: false, reason: "invalid-config" };
  }

  const redirectUris = redirectsRaw.split(",").map((entry) => entry.trim());
  if (
    redirectUris.length === 0 ||
    redirectUris.length > MAX_REDIRECT_URIS ||
    redirectUris.some((entry) => !parseExactRedirectUri(entry)) ||
    new Set(redirectUris).size !== redirectUris.length
  ) {
    return { enabled: false, reason: "invalid-config" };
  }

  return {
    enabled: true,
    config: { issuer, clientId, redirectUris, subject },
  };
}
