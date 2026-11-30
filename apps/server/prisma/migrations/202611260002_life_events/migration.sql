CREATE TABLE "PetStoryEvent" (
  id UUID PRIMARY KEY, "accountId" UUID NOT NULL, "petId" UUID NOT NULL,
  "originRunId" UUID NOT NULL UNIQUE REFERENCES "BehaviorRun"(id),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','responding','resolved','closed')),
  draft JSONB NOT NULL, "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL, "acceptedAt" TIMESTAMPTZ(3),
  "responseText" VARCHAR(500), "memoryEpoch" INTEGER NOT NULL, outcome JSONB,
  "leaseToken" UUID, "leaseUntil" TIMESTAMPTZ(3),
  FOREIGN KEY ("petId","accountId") REFERENCES "PetState"("petId","accountId")
);
CREATE INDEX "PetStoryEvent_status_expiresAt_idx" ON "PetStoryEvent"(status,"expiresAt");
CREATE INDEX "PetStoryEvent_petId_status_createdAt_idx" ON "PetStoryEvent"("petId",status,"createdAt");
CREATE TABLE "PetStoryDraftJob" (
  "runId" UUID PRIMARY KEY REFERENCES "BehaviorRun"(id),
  "petId" UUID NOT NULL REFERENCES "Pet"(id),
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','working','completed','obsolete','failed')),
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "PetStoryDraftJob_status_updatedAt_idx" ON "PetStoryDraftJob"(status,"updatedAt");
ALTER TABLE "MemoryEntry" ADD COLUMN "sourceEventId" UUID UNIQUE REFERENCES "PetStoryEvent"(id);
