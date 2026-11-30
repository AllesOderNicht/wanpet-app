CREATE TABLE "PetLifetime" (
  "petId" UUID PRIMARY KEY REFERENCES "Pet"(id) ON DELETE RESTRICT,
  "bornAt" TIMESTAMPTZ(3) NOT NULL,
  "birthTimezone" VARCHAR(80) NOT NULL,
  "origin" TEXT NOT NULL CHECK ("origin" IN ('birth','legacy')),
  "birthPillars" JSONB,
  "anniversaryAt" TIMESTAMPTZ(3) NOT NULL,
  "nextAt" TIMESTAMPTZ(3) NOT NULL,
  "healthSeed" UUID NOT NULL,
  "settledHours" INTEGER NOT NULL DEFAULT 0 CHECK ("settledHours" >= 0),
  "month" INTEGER NOT NULL DEFAULT 1 CHECK ("month" BETWEEN 1 AND 12),
  "health" INTEGER NOT NULL DEFAULT 100 CHECK ("health" BETWEEN 0 AND 100),
  "fullnessUnits" INTEGER NOT NULL DEFAULT 10000 CHECK ("fullnessUnits" BETWEEN 0 AND 10000),
  "portions" INTEGER NOT NULL DEFAULT 0 CHECK ("portions" >= 0),
  "nextForageAt" TIMESTAMPTZ(3),
  "nextTendAt" TIMESTAMPTZ(3),
  "diedAt" TIMESTAMPTZ(3),
  "deathReason" TEXT CHECK ("deathReason" IN ('old_age','hunger','illness')),
  CHECK (("diedAt" IS NULL) = ("deathReason" IS NULL))
);
CREATE INDEX "PetLifetime_diedAt_nextAt_idx" ON "PetLifetime" ("diedAt","nextAt");
CREATE TABLE "PetLifeMonth" (
  "petId" UUID NOT NULL REFERENCES "PetLifetime"("petId") ON DELETE RESTRICT,
  "month" INTEGER NOT NULL CHECK ("month" BETWEEN 1 AND 12),
  "startedAt" TIMESTAMPTZ(3) NOT NULL,
  "profile" JSONB NOT NULL,
  PRIMARY KEY ("petId","month")
);
CREATE TABLE "PetCareLedger" (
  "id" UUID PRIMARY KEY,
  "petId" UUID NOT NULL REFERENCES "PetLifetime"("petId") ON DELETE RESTRICT,
  "source" TEXT NOT NULL,
  "at" TIMESTAMPTZ(3) NOT NULL,
  "quantity" INTEGER NOT NULL
);
CREATE INDEX "PetCareLedger_petId_at_idx" ON "PetCareLedger" ("petId","at");
CREATE TABLE "WorldBulletin" (
  "id" TEXT PRIMARY KEY, "source" TEXT NOT NULL, "title" VARCHAR(320) NOT NULL,
  "url" TEXT NOT NULL, "topic" TEXT NOT NULL, "occurredAt" TIMESTAMPTZ(3) NOT NULL,
  "latitude" DOUBLE PRECISION, "longitude" DOUBLE PRECISION
);
CREATE INDEX "WorldBulletin_occurredAt_idx" ON "WorldBulletin" ("occurredAt");
