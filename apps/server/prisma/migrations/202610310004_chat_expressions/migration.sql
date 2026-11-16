ALTER TABLE "ImageJob" ADD COLUMN "width" INTEGER NOT NULL DEFAULT 2048;
ALTER TABLE "ImageJob" ADD COLUMN "height" INTEGER NOT NULL DEFAULT 2048;
UPDATE "ImageJob" AS j SET "width"=a.width,"height"=a.height FROM "MediaAsset" AS a WHERE j."imageId"=a.id;
ALTER TABLE "ImageJob" ADD CONSTRAINT "ImageJob_dimensions" CHECK (width BETWEEN 1 AND 8192 AND height BETWEEN 1 AND 8192);

CREATE UNIQUE INDEX "PetState_petId_accountId_key" ON "PetState"("petId","accountId");
CREATE TABLE "ChatExpression" (
  id UUID NOT NULL PRIMARY KEY,
  "accountId" UUID NOT NULL,
  "petId" UUID NOT NULL,
  "appearanceVersionId" UUID NOT NULL,
  "createdByTurnId" UUID NOT NULL,
  "sessionId" UUID NOT NULL,
  epoch INTEGER NOT NULL,
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  "frameIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "frameDurationsMs" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  "quotaDay" VARCHAR(10) NOT NULL,
  "sourceUrl" TEXT,
  error TEXT,
  "submittedAt" TIMESTAMPTZ(3),
  "amountFen" INTEGER NOT NULL DEFAULT 0,
  "budgetDay" VARCHAR(10),
  "chargeStatus" TEXT NOT NULL DEFAULT 'none',
  "deletedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ChatExpression_pet_account_owner" FOREIGN KEY ("petId","accountId") REFERENCES "PetState"("petId","accountId") ON DELETE RESTRICT,
  CONSTRAINT "ChatExpression_appearance_owner" FOREIGN KEY ("appearanceVersionId","petId") REFERENCES "AppearanceVersion"(id,"petId") ON DELETE RESTRICT,
  CONSTRAINT "ChatExpression_source_turn" FOREIGN KEY ("createdByTurnId") REFERENCES "ChatTurn"(id) ON DELETE RESTRICT,
  CONSTRAINT "ChatExpression_frame_timing" CHECK (cardinality("frameIds")=cardinality("frameDurationsMs") AND cardinality("frameIds")<=120 AND 0<ALL("frameDurationsMs")),
  CONSTRAINT "ChatExpression_charge" CHECK ("amountFen">=0)
);
CREATE UNIQUE INDEX "ChatExpression_id_petId_appearanceVersionId_key" ON "ChatExpression"(id,"petId","appearanceVersionId");
CREATE INDEX "ChatExpression_petId_appearanceVersionId_key_status_idx" ON "ChatExpression"("petId","appearanceVersionId",key,status);
CREATE INDEX "ChatExpression_petId_quotaDay_idx" ON "ChatExpression"("petId","quotaDay");
CREATE INDEX "ChatExpression_status_updatedAt_idx" ON "ChatExpression"(status,"updatedAt");
CREATE TABLE "ChatExpressionState" (
  "petId" UUID NOT NULL PRIMARY KEY,
  "accountId" UUID NOT NULL,
  "sessionId" UUID NOT NULL,
  "turnId" UUID NOT NULL,
  "appearanceVersionId" UUID NOT NULL,
  epoch INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  key TEXT NOT NULL DEFAULT 'calm',
  label TEXT NOT NULL DEFAULT '安静陪伴',
  "expressionId" UUID,
  error TEXT,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ChatExpressionState_pet_account_owner" FOREIGN KEY ("petId","accountId") REFERENCES "PetState"("petId","accountId") ON DELETE RESTRICT,
  CONSTRAINT "ChatExpressionState_appearance_owner" FOREIGN KEY ("appearanceVersionId","petId") REFERENCES "AppearanceVersion"(id,"petId") ON DELETE RESTRICT,
  CONSTRAINT "ChatExpressionState_source_turn" FOREIGN KEY ("turnId") REFERENCES "ChatTurn"(id) ON DELETE RESTRICT,
  CONSTRAINT "ChatExpressionState_expression_owner" FOREIGN KEY ("expressionId","petId","appearanceVersionId") REFERENCES "ChatExpression"(id,"petId","appearanceVersionId") ON DELETE RESTRICT
);
CREATE INDEX "ChatExpressionState_status_updatedAt_idx" ON "ChatExpressionState"(status,"updatedAt");
