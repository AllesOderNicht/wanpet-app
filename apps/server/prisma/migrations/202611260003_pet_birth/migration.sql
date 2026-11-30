-- A birth reservation precedes the playable Pet row. The worker publishes both atomically.
CREATE TABLE "PetArtJob" (
  "id" UUID PRIMARY KEY, "accountId" UUID NOT NULL REFERENCES "Account"("id"),
  "petId" UUID NOT NULL, "month" INTEGER NOT NULL CHECK ("month" BETWEEN 1 AND 12),
  "timezone" VARCHAR(100) NOT NULL, "description" TEXT NOT NULL DEFAULT '',
  "references" BYTEA[] NOT NULL DEFAULT '{}', "status" VARCHAR(20) NOT NULL DEFAULT 'queued'
    CHECK ("status" IN ('queued','generating','failed','ready','obsolete')),
  "error" VARCHAR(64), "notBefore" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lease" UUID, "attempt" INTEGER NOT NULL DEFAULT 0, "skillHash" CHAR(64), "baseImage" BYTEA, "actionSheet" BYTEA,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "PetArtJob_petId_month_key" ON "PetArtJob"("petId","month");
CREATE UNIQUE INDEX "PetArtJob_one_birth" ON "PetArtJob"("accountId") WHERE "month" = 1;
CREATE INDEX "PetArtJob_status_notBefore_idx" ON "PetArtJob"("status","notBefore");
CREATE INDEX "PetArtJob_accountId_month_idx" ON "PetArtJob"("accountId","month");
CREATE TABLE "PetArtBlob" (
  "id" UUID PRIMARY KEY, "accountId" UUID NOT NULL REFERENCES "Account"("id"), "bytes" BYTEA NOT NULL
);
CREATE TABLE "PetArtEdition" (
  "appearanceVersionId" UUID PRIMARY KEY REFERENCES "AppearanceVersion"("id"),
  "petId" UUID NOT NULL REFERENCES "Pet"("id"), "accountId" UUID NOT NULL REFERENCES "Account"("id"),
  "month" INTEGER NOT NULL CHECK ("month" BETWEEN 1 AND 12),
  "contentVersionId" UUID NOT NULL UNIQUE REFERENCES "ContentVersion"("id"),
  "posterId" UUID NOT NULL REFERENCES "PetArtBlob"("id"), "gifId" UUID NOT NULL REFERENCES "PetArtBlob"("id")
);
CREATE UNIQUE INDEX "PetArtEdition_petId_month_key" ON "PetArtEdition"("petId","month");
CREATE TABLE "PetArtCall" (
 "id" UUID PRIMARY KEY, "jobId" UUID NOT NULL REFERENCES "PetArtJob"("id"), "step" VARCHAR(12) NOT NULL,
 "day" VARCHAR(10) NOT NULL, "reservedFen" INTEGER NOT NULL CHECK ("reservedFen" >= 0),
 "status" VARCHAR(20) NOT NULL, "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "finishedAt" TIMESTAMPTZ(3)
);
CREATE INDEX "PetArtCall_day_status_idx" ON "PetArtCall"("day","status");
ALTER TABLE "MediaAsset" DROP CONSTRAINT "MediaAsset_owner";
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_owner" CHECK (
 ("kind"='postcard' AND "turnId" IS NULL AND "destination" IS NOT NULL AND "appearance" IS NOT NULL AND "theme" IS NOT NULL AND "style" IS NOT NULL
 AND (("appearance" LIKE 'individual:%' AND "accountId" IS NOT NULL) OR ("appearance" NOT LIKE 'individual:%' AND "accountId" IS NULL)))
 OR ("kind" IN ('upload','chat') AND "accountId" IS NOT NULL)
);
