-- Additive SSO-1B provider persistence. No existing auth data is modified.
CREATE TABLE "OidcAuthorizationCode" (
 "id" TEXT NOT NULL,
 "codeHash" TEXT NOT NULL,
 "clientId" TEXT NOT NULL,
 "redirectUri" TEXT NOT NULL,
 "subject" TEXT NOT NULL,
 "codeChallenge" TEXT NOT NULL,
 "nonce" TEXT NOT NULL,
 "scope" TEXT NOT NULL,
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "consumedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "OidcAuthorizationCode_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "OidcAuthorizationCode_codeHash_key" ON "OidcAuthorizationCode"("codeHash");
CREATE INDEX "OidcAuthorizationCode_expiresAt_idx" ON "OidcAuthorizationCode"("expiresAt");
CREATE INDEX "OidcAuthorizationCode_clientId_createdAt_idx" ON "OidcAuthorizationCode"("clientId","createdAt");
CREATE INDEX "OidcAuthorizationCode_subject_idx" ON "OidcAuthorizationCode"("subject");
