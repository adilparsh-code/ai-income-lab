import test from "node:test";
import assert from "node:assert/strict";
import {
  parseCanonicalHttpsOrigin,
  parseExactRedirectUri,
  readOidcProviderConfig,
} from "../config";

test("OIDC provider remains disabled by default", () => {
  assert.deepEqual(readOidcProviderConfig({}), { enabled: false, reason: "disabled" });
});

test("OIDC provider fails closed when enabled configuration is incomplete", () => {
  assert.deepEqual(readOidcProviderConfig({ OIDC_ENABLED: "true" }), {
    enabled: false,
    reason: "missing-config",
  });
});

test("canonical issuer requires HTTPS origin without path or credentials", () => {
  assert.equal(parseCanonicalHttpsOrigin("https://identity.example.com"), "https://identity.example.com");
  assert.equal(parseCanonicalHttpsOrigin("http://identity.example.com"), null);
  assert.equal(parseCanonicalHttpsOrigin("https://identity.example.com/path"), null);
  assert.equal(parseCanonicalHttpsOrigin("https://user:pass@identity.example.com"), null);
  assert.equal(parseCanonicalHttpsOrigin("https://identity.example.com?x=1"), null);
});

test("redirect URI is exact HTTPS URL and rejects wildcard/query/fragment", () => {
  assert.equal(
    parseExactRedirectUri("https://agent.example.com/api/oidc/callback"),
    "https://agent.example.com/api/oidc/callback",
  );
  assert.equal(parseExactRedirectUri("http://agent.example.com/callback"), null);
  assert.equal(parseExactRedirectUri("https://agent.example.com/*"), null);
  assert.equal(parseExactRedirectUri("https://agent.example.com/callback?next=/"), null);
  assert.equal(parseExactRedirectUri("https://agent.example.com/callback#frag"), null);
});

test("configured redirect list rejects duplicates and over-broad/malformed values", () => {
  const base = {
    OIDC_ENABLED: "1",
    OIDC_ISSUER: "https://identity.example.com",
    OIDC_AIA_CLIENT_ID: "aia-agent",
    OIDC_SUBJECT_ID: "operator-opaque-subject-v1",
  };
  assert.equal(readOidcProviderConfig({
    ...base,
    OIDC_ALLOWED_REDIRECT_URIS: "https://agent.example.com/callback,https://agent.example.com/callback",
  }).enabled, false);
  assert.equal(readOidcProviderConfig({
    ...base,
    OIDC_ALLOWED_REDIRECT_URIS: "https://agent.example.com/callback",
  }).enabled, true);
});
