import "server-only";

import { createHash, randomBytes } from "node:crypto";
import { db } from "@/lib/db";

const AUTHORIZATION_CODE_TTL_MS = 90_000;
const MAX_CODE_LENGTH = 128;

export interface IssuedAuthorizationCode {
  code: string;
  expiresAt: Date;
}

export interface ConsumedAuthorizationCode {
  clientId: string;
  redirectUri: string;
  subject: string;
  nonce: string;
  scope: string;
}

/** Raw authorization codes are returned once; only their SHA-256 hash is stored. */
export async function issueAuthorizationCode(input: {
  clientId: string;
  redirectUri: string;
  subject: string;
  codeChallenge: string;
  nonce: string;
  scope: string;
}): Promise<IssuedAuthorizationCode> {
  const values = [
    input.clientId,
    input.redirectUri,
    input.subject,
    input.codeChallenge,
    input.nonce,
    input.scope,
  ];
  if (values.some((value) => typeof value !== "string" || value.length === 0 || value.length > 2048)) {
    throw new Error("Invalid authorization transaction");
  }

  const code = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + AUTHORIZATION_CODE_TTL_MS);
  await db.oidcAuthorizationCode.create({
    data: {
      codeHash: sha256(code),
      clientId: input.clientId,
      redirectUri: input.redirectUri,
      subject: input.subject,
      codeChallenge: input.codeChallenge,
      nonce: input.nonce,
      scope: input.scope,
      expiresAt,
    },
  });
  return { code, expiresAt };
}

/**
 * Consume a code with a conditional update. A concurrent/replayed exchange can
 * win only once. The PKCE verifier is checked before the consume operation;
 * only its S256 digest is compared with the stored challenge.
 */
export async function consumeAuthorizationCode(input: {
  code: unknown;
  clientId: string;
  redirectUri: string;
  codeVerifier: unknown;
}): Promise<ConsumedAuthorizationCode | null> {
  if (
    typeof input.code !== "string" ||
    input.code.length === 0 ||
    input.code.length > MAX_CODE_LENGTH ||
    typeof input.codeVerifier !== "string" ||
    input.codeVerifier.length < 43 ||
    input.codeVerifier.length > 128
  ) {
    return null;
  }

  const codeHash = sha256(input.code);
  const row = await db.oidcAuthorizationCode.findUnique({ where: { codeHash } });
  const now = new Date();
  if (
    !row ||
    row.clientId !== input.clientId ||
    row.redirectUri !== input.redirectUri ||
    row.expiresAt.getTime() <= now.getTime() ||
    row.consumedAt !== null
  ) {
    return null;
  }

  const expected = createHash("sha256").update(input.codeVerifier, "utf8").digest("base64url");
  if (!constantTimeEquals(expected, row.codeChallenge)) return null;

  const consumed = await db.oidcAuthorizationCode.updateMany({
    where: {
      id: row.id,
      codeHash,
      clientId: input.clientId,
      redirectUri: input.redirectUri,
      consumedAt: null,
      expiresAt: { gt: now },
    },
    data: { consumedAt: now },
  });
  if (consumed.count !== 1) return null;

  return {
    clientId: row.clientId,
    redirectUri: row.redirectUri,
    subject: row.subject,
    nonce: row.nonce,
    scope: row.scope,
  };
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function constantTimeEquals(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && a.length > 0 && requireTimingSafeEqual(a, b);
}

function requireTimingSafeEqual(a: Buffer, b: Buffer): boolean {
  // Imported statically from node:crypto through the function's closure.
  return timingSafeEqual(a, b);
}

import { timingSafeEqual } from "node:crypto";
