import { NextResponse } from "next/server";
import { readOidcProviderConfig } from "@/lib/oidc/config";

/**
 * Minimal OIDC discovery metadata.
 * No endpoint is advertised unless the default-off provider is fully configured.
 * Token/authorization endpoints are intentionally not implemented in this slice.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const result = readOidcProviderConfig();
  if (!result.enabled) {
    return NextResponse.json(
      { error: "OIDC provider is unavailable" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }

  const { issuer } = result.config;
  return NextResponse.json(
    {
      issuer,
      response_types_supported: [],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: [],
      claims_supported: ["iss", "sub", "aud", "iat", "exp", "nonce"],
    },
    {
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}
