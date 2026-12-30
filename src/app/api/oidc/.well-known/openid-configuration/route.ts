import { NextResponse } from "next/server";
import { readOidcProviderConfig } from "@/lib/oidc/config";

/**
 * Discovery is deliberately unavailable until a complete, tested OIDC provider
 * contract exists. Advertising a partial issuer or empty protocol capabilities
 * can mislead relying parties and must not be treated as a usable OP.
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

  // This slice implements config validation only. Do not publish discovery
  // metadata before authorization, token, JWKS and signing behavior exist.
  return NextResponse.json(
    { error: "OIDC provider is not ready" },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}
