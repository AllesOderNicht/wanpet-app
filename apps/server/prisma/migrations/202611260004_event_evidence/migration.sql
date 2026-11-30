ALTER TABLE "PetStoryEvent" ADD COLUMN "newsSourceId" VARCHAR(160), ADD COLUMN "consentRevision" INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX "PetStoryEvent_petId_newsSourceId_key" ON "PetStoryEvent"("petId","newsSourceId");

CREATE TABLE "PetStoryEvidence" (
  "eventId" UUID NOT NULL REFERENCES "PetStoryEvent"(id),
  "memoryId" UUID NOT NULL REFERENCES "MemoryEntry"(id),
  revision INTEGER NOT NULL CHECK(revision > 0),
  PRIMARY KEY ("eventId","memoryId")
);
CREATE INDEX "PetStoryEvidence_memoryId_idx" ON "PetStoryEvidence"("memoryId");
