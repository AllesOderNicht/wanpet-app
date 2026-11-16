ALTER TABLE "ChatRoom" ADD COLUMN "utteranceRevision" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ChatRoom" ADD COLUMN "latestUtteranceId" UUID;
ALTER TABLE "ChatTurn" ALTER COLUMN "sessionId" DROP NOT NULL;
ALTER TABLE "ChatTurn" ADD COLUMN origin TEXT NOT NULL DEFAULT 'user';
ALTER TABLE "ChatTurn" ADD COLUMN "utteranceMode" TEXT;
ALTER TABLE "ChatTurn" ADD COLUMN "utteranceRunId" UUID;
ALTER TABLE "ChatTurn" ADD COLUMN "handledAt" TIMESTAMPTZ(3);
CREATE UNIQUE INDEX "ChatTurn_petId_id_key" ON "ChatTurn"("petId",id);
CREATE UNIQUE INDEX "ChatTurn_utteranceRunId_key" ON "ChatTurn"("utteranceRunId");
ALTER TABLE "ChatRoom" ADD CONSTRAINT "ChatRoom_petId_latestUtteranceId_fkey" FOREIGN KEY ("petId","latestUtteranceId") REFERENCES "ChatTurn"("petId",id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TABLE "PetUtteranceJob" (
  "runId" UUID NOT NULL PRIMARY KEY,
  mode TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  context JSONB,
  "leaseOwner" UUID,
  "leaseUntil" TIMESTAMPTZ(3),
  "startedAt" TIMESTAMPTZ(3),
  "finishedAt" TIMESTAMPTZ(3),
  error TEXT,
  usage JSONB,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PetUtteranceJob_runId_fkey" FOREIGN KEY ("runId") REFERENCES "BehaviorRun"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PetUtteranceJob_mode" CHECK (mode IN ('question','monologue','thought')),
  CONSTRAINT "PetUtteranceJob_status" CHECK (status IN ('queued','generating','completed','cancelled','failed','unknown'))
);
CREATE INDEX "PetUtteranceJob_status_createdAt_idx" ON "PetUtteranceJob"(status,"createdAt");
ALTER TABLE "ChatTurn" ADD CONSTRAINT "ChatTurn_utteranceRunId_fkey" FOREIGN KEY ("utteranceRunId") REFERENCES "PetUtteranceJob"("runId") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ChatTurn" ADD CONSTRAINT "ChatTurn_origin" CHECK (
  (origin='user' AND "sessionId" IS NOT NULL AND "utteranceMode" IS NULL AND "utteranceRunId" IS NULL)
  OR (origin='pet' AND "sessionId" IS NULL AND "utteranceMode" IN ('question','monologue','thought') AND "utteranceRunId" IS NOT NULL AND "userText"='')
);
