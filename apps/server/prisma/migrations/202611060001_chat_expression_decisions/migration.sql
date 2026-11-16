BEGIN;

ALTER TABLE "ChatExpressionState" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1,
  ALTER COLUMN "status" SET DEFAULT 'ready';

CREATE TABLE "ChatExpressionDecision" (
  "turnId" UUID PRIMARY KEY REFERENCES "ChatTurn"("id") ON DELETE RESTRICT,
  "petId" UUID NOT NULL,
  "accountId" UUID NOT NULL,
  "sessionId" UUID NOT NULL,
  "appearanceVersionId" UUID NOT NULL,
  "epoch" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'queued' CHECK ("status" IN ('queued','running','ready','superseded','obsolete','failed')),
  "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" >= 0),
  "nextAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "choice" TEXT,
  "error" TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("petId","accountId") REFERENCES "PetState"("petId","accountId") ON DELETE RESTRICT,
  FOREIGN KEY ("appearanceVersionId","petId") REFERENCES "AppearanceVersion"("id","petId") ON DELETE RESTRICT
);
CREATE INDEX "ChatExpressionDecision_status_nextAt_idx" ON "ChatExpressionDecision"("status","nextAt");

-- Adopt only outstanding selections. Completed conversations are never replayed.
INSERT INTO "ChatExpressionDecision" ("turnId","petId","accountId","sessionId","appearanceVersionId","epoch","createdAt")
SELECT "turnId","petId","accountId","sessionId","appearanceVersionId","epoch","updatedAt"
FROM "ChatExpressionState" WHERE "status" IN ('queued','running');
UPDATE "ChatExpressionState" SET "status"='ready', "error"=NULL WHERE "status" IN ('queued','running');

COMMIT;
