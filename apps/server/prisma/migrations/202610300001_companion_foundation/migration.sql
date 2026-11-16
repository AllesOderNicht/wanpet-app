-- DropIndex
DROP INDEX "Pet_playerId_key";

-- AlterTable
ALTER TABLE "Player" ADD COLUMN     "activePetId" UUID;

-- AlterTable
ALTER TABLE "ChatTurn" ADD COLUMN     "memoryEpoch" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "memoryRevision" INTEGER NOT NULL DEFAULT 0,
ALTER COLUMN "memoryStatus" SET DEFAULT 'ready';

-- AlterTable
ALTER TABLE "Trip" ADD COLUMN     "petId" UUID;

-- CreateTable
CREATE TABLE "EnvironmentPreference" (
    "accountId" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "consentRevision" INTEGER NOT NULL DEFAULT 0,
    "consent" TEXT NOT NULL DEFAULT 'unset',
    "timezone" VARCHAR(80) NOT NULL DEFAULT 'UTC',
    "cityId" TEXT,
    "cityLabel" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EnvironmentPreference_pkey" PRIMARY KEY ("accountId")
);

-- CreateTable
CREATE TABLE "CityWeather" (
    "cityId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "fetchedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CityWeather_pkey" PRIMARY KEY ("cityId")
);

-- CreateTable
CREATE TABLE "PetState" (
    "petId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "state" JSONB NOT NULL,
    "appearanceVersionId" UUID NOT NULL,
    "capabilityVersion" INTEGER NOT NULL DEFAULT 1,
    "executionId" UUID,
    "decisionOwner" UUID,
    "decisionUntil" TIMESTAMPTZ(3),
    "fencingToken" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PetState_pkey" PRIMARY KEY ("petId")
);

-- CreateTable
CREATE TABLE "AppearanceVersion" (
    "id" UUID NOT NULL,
    "petId" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "referenceHash" CHAR(64) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AppearanceVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentVersion" (
    "id" UUID NOT NULL,
    "appearanceVersionId" UUID NOT NULL,
    "semanticKey" VARCHAR(120) NOT NULL,
    "kind" TEXT NOT NULL,
    "label" VARCHAR(80) NOT NULL,
    "manifest" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ready',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContentVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssetArtifact" (
    "id" UUID NOT NULL,
    "contentVersionId" UUID NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "bytes" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,

    CONSTRAINT "AssetArtifact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PetCapability" (
    "petId" UUID NOT NULL,
    "appearanceVersionId" UUID NOT NULL,
    "contentVersionId" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "PetCapability_pkey" PRIMARY KEY ("petId","contentVersionId")
);

-- CreateTable
CREATE TABLE "ActionExecution" (
    "id" UUID NOT NULL,
    "petId" UUID NOT NULL,
    "contentVersionId" UUID NOT NULL,
    "runId" UUID,
    "status" TEXT NOT NULL DEFAULT 'active',
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "completedAt" TIMESTAMPTZ(3),
    "stateVersion" INTEGER NOT NULL,

    CONSTRAINT "ActionExecution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActionEffectLedger" (
    "executionId" UUID NOT NULL,
    "phase" TEXT NOT NULL,
    "effect" JSONB NOT NULL,

    CONSTRAINT "ActionEffectLedger_pkey" PRIMARY KEY ("executionId","phase")
);

-- CreateTable
CREATE TABLE "BehaviorHourPlan" (
    "id" UUID NOT NULL,
    "petId" UUID NOT NULL,
    "hourStartUtc" TIMESTAMPTZ(3) NOT NULL,
    "count" INTEGER NOT NULL,
    "dispatched" INTEGER NOT NULL DEFAULT 0,
    "partial" BOOLEAN NOT NULL DEFAULT false,
    "algorithmVersion" TEXT NOT NULL DEFAULT 'utc-strata-v1',

    CONSTRAINT "BehaviorHourPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BehaviorScheduleSlot" (
    "id" UUID NOT NULL,
    "planId" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "plannedAt" TIMESTAMPTZ(3) NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "leaseOwner" UUID,
    "leaseUntil" TIMESTAMPTZ(3),
    "fencingToken" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "BehaviorScheduleSlot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BehaviorRun" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "petId" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "sourceKey" VARCHAR(200) NOT NULL,
    "slotId" UUID,
    "turnId" UUID,
    "requestHash" CHAR(64) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "result" JSONB,
    "context" JSONB,
    "request" JSONB,
    "response" JSONB,
    "steps" JSONB,
    "startedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(3),
    "traceExpiresAt" TIMESTAMPTZ(3),
    "timezone" VARCHAR(80) NOT NULL,
    "localDate" VARCHAR(10) NOT NULL,

    CONSTRAINT "BehaviorRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RenderReceipt" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "deviceSessionId" VARCHAR(120) NOT NULL,
    "executionId" UUID NOT NULL,
    "contentVersionId" UUID NOT NULL,
    "stateVersion" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RenderReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LifeEvent" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "petId" UUID NOT NULL,
    "eventKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "timezone" VARCHAR(80) NOT NULL,
    "localDate" VARCHAR(10) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LifeEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountMemoryState" (
    "accountId" UUID NOT NULL,
    "memoryRevision" INTEGER NOT NULL DEFAULT 0,
    "memoryEpoch" INTEGER NOT NULL DEFAULT 0,
    "preferredAddress" VARCHAR(80),

    CONSTRAINT "AccountMemoryState_pkey" PRIMARY KEY ("accountId")
);

-- CreateTable
CREATE TABLE "MemoryEntry" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "petId" UUID,
    "scope" TEXT NOT NULL,
    "scopeOwnerKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "canonicalKey" VARCHAR(180) NOT NULL,
    "text" VARCHAR(1000) NOT NULL,
    "sourceTurnId" UUID,
    "status" TEXT NOT NULL DEFAULT 'active',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MemoryEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MemoryEntity" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "scopeOwnerKey" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "canonicalName" VARCHAR(160) NOT NULL,

    CONSTRAINT "MemoryEntity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MemoryRelation" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "petId" UUID NOT NULL,
    "subjectId" UUID NOT NULL,
    "predicate" VARCHAR(80) NOT NULL,
    "objectId" UUID NOT NULL,
    "evidenceMemoryId" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'confirmed',
    "revision" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "MemoryRelation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProfileChangeProposal" (
    "id" UUID NOT NULL,
    "petId" UUID NOT NULL,
    "traitKey" TEXT NOT NULL,
    "delta" DOUBLE PRECISION NOT NULL,
    "evidenceMemoryId" UUID NOT NULL,
    "localDate" VARCHAR(10) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "appliedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ProfileChangeProposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GenerationJob" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "petId" UUID NOT NULL,
    "appearanceVersionId" UUID NOT NULL,
    "createdByTurnId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "description" VARCHAR(1000) NOT NULL,
    "semanticKey" VARCHAR(120) NOT NULL,
    "dedupeKey" CHAR(64) NOT NULL,
    "workflowVersion" TEXT NOT NULL DEFAULT 'held-pose-v1',
    "status" TEXT NOT NULL DEFAULT 'queued',
    "error" TEXT,
    "outputContentVersionId" UUID,
    "sourceUrl" TEXT,
    "sourceHash" CHAR(64),
    "reservedFen" INTEGER NOT NULL DEFAULT 0,
    "budgetDay" VARCHAR(10),
    "submittedAt" TIMESTAMPTZ(3),
    "chargedFen" INTEGER,
    "nextAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deadlineAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GenerationJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GenerationBudget" (
    "scope" TEXT NOT NULL,
    "day" VARCHAR(10) NOT NULL,
    "reservedFen" INTEGER NOT NULL DEFAULT 0,
    "spentFen" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "GenerationBudget_pkey" PRIMARY KEY ("scope","day")
);

-- CreateTable
CREATE TABLE "CompanionToolCall" (
    "turnId" UUID NOT NULL,
    "callId" VARCHAR(160) NOT NULL,
    "name" TEXT NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanionToolCall_pkey" PRIMARY KEY ("turnId","callId")
);

-- CreateIndex
CREATE UNIQUE INDEX "PetState_executionId_key" ON "PetState"("executionId");

-- CreateIndex
CREATE UNIQUE INDEX "AppearanceVersion_petId_version_key" ON "AppearanceVersion"("petId", "version");

-- CreateIndex
CREATE INDEX "ContentVersion_appearanceVersionId_semanticKey_status_idx" ON "ContentVersion"("appearanceVersionId", "semanticKey", "status");

-- CreateIndex
CREATE INDEX "ActionExecution_status_endsAt_idx" ON "ActionExecution"("status", "endsAt");

-- CreateIndex
CREATE UNIQUE INDEX "BehaviorHourPlan_petId_hourStartUtc_key" ON "BehaviorHourPlan"("petId", "hourStartUtc");

-- CreateIndex
CREATE INDEX "BehaviorScheduleSlot_status_plannedAt_idx" ON "BehaviorScheduleSlot"("status", "plannedAt");

-- CreateIndex
CREATE UNIQUE INDEX "BehaviorScheduleSlot_planId_ordinal_key" ON "BehaviorScheduleSlot"("planId", "ordinal");

-- CreateIndex
CREATE UNIQUE INDEX "BehaviorRun_slotId_key" ON "BehaviorRun"("slotId");

-- CreateIndex
CREATE INDEX "BehaviorRun_petId_startedAt_idx" ON "BehaviorRun"("petId", "startedAt");

-- CreateIndex
CREATE INDEX "BehaviorRun_traceExpiresAt_idx" ON "BehaviorRun"("traceExpiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "BehaviorRun_accountId_sourceKey_key" ON "BehaviorRun"("accountId", "sourceKey");

-- CreateIndex
CREATE UNIQUE INDEX "RenderReceipt_runId_deviceSessionId_kind_key" ON "RenderReceipt"("runId", "deviceSessionId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "LifeEvent_eventKey_key" ON "LifeEvent"("eventKey");

-- CreateIndex
CREATE INDEX "LifeEvent_accountId_petId_createdAt_idx" ON "LifeEvent"("accountId", "petId", "createdAt");

-- CreateIndex
CREATE INDEX "MemoryEntry_accountId_scopeOwnerKey_status_idx" ON "MemoryEntry"("accountId", "scopeOwnerKey", "status");

-- CreateIndex
CREATE UNIQUE INDEX "MemoryEntity_id_accountId_key" ON "MemoryEntity"("id", "accountId");

-- CreateIndex
CREATE UNIQUE INDEX "MemoryRelation_petId_subjectId_predicate_objectId_key" ON "MemoryRelation"("petId", "subjectId", "predicate", "objectId");

-- CreateIndex
CREATE UNIQUE INDEX "ProfileChangeProposal_petId_traitKey_evidenceMemoryId_key" ON "ProfileChangeProposal"("petId", "traitKey", "evidenceMemoryId");

-- CreateIndex
CREATE INDEX "GenerationJob_status_nextAt_idx" ON "GenerationJob"("status", "nextAt");

-- CreateIndex
CREATE UNIQUE INDEX "GenerationJob_accountId_dedupeKey_key" ON "GenerationJob"("accountId", "dedupeKey");

-- CreateIndex
CREATE INDEX "Pet_playerId_idx" ON "Pet"("playerId");

-- AddForeignKey
ALTER TABLE "Trip" ADD CONSTRAINT "Trip_petId_fkey" FOREIGN KEY ("petId") REFERENCES "Pet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EnvironmentPreference" ADD CONSTRAINT "EnvironmentPreference_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PetState" ADD CONSTRAINT "PetState_petId_fkey" FOREIGN KEY ("petId") REFERENCES "Pet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PetState" ADD CONSTRAINT "PetState_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PetState" ADD CONSTRAINT "PetState_appearanceVersionId_fkey" FOREIGN KEY ("appearanceVersionId") REFERENCES "AppearanceVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PetState" ADD CONSTRAINT "PetState_executionId_fkey" FOREIGN KEY ("executionId") REFERENCES "ActionExecution"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppearanceVersion" ADD CONSTRAINT "AppearanceVersion_petId_fkey" FOREIGN KEY ("petId") REFERENCES "Pet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentVersion" ADD CONSTRAINT "ContentVersion_appearanceVersionId_fkey" FOREIGN KEY ("appearanceVersionId") REFERENCES "AppearanceVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssetArtifact" ADD CONSTRAINT "AssetArtifact_contentVersionId_fkey" FOREIGN KEY ("contentVersionId") REFERENCES "ContentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PetCapability" ADD CONSTRAINT "PetCapability_petId_fkey" FOREIGN KEY ("petId") REFERENCES "Pet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PetCapability" ADD CONSTRAINT "PetCapability_appearanceVersionId_fkey" FOREIGN KEY ("appearanceVersionId") REFERENCES "AppearanceVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PetCapability" ADD CONSTRAINT "PetCapability_contentVersionId_fkey" FOREIGN KEY ("contentVersionId") REFERENCES "ContentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionExecution" ADD CONSTRAINT "ActionExecution_petId_fkey" FOREIGN KEY ("petId") REFERENCES "Pet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionExecution" ADD CONSTRAINT "ActionExecution_contentVersionId_fkey" FOREIGN KEY ("contentVersionId") REFERENCES "ContentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActionEffectLedger" ADD CONSTRAINT "ActionEffectLedger_executionId_fkey" FOREIGN KEY ("executionId") REFERENCES "ActionExecution"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BehaviorHourPlan" ADD CONSTRAINT "BehaviorHourPlan_petId_fkey" FOREIGN KEY ("petId") REFERENCES "Pet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BehaviorScheduleSlot" ADD CONSTRAINT "BehaviorScheduleSlot_planId_fkey" FOREIGN KEY ("planId") REFERENCES "BehaviorHourPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BehaviorRun" ADD CONSTRAINT "BehaviorRun_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BehaviorRun" ADD CONSTRAINT "BehaviorRun_petId_fkey" FOREIGN KEY ("petId") REFERENCES "Pet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BehaviorRun" ADD CONSTRAINT "BehaviorRun_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "BehaviorScheduleSlot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RenderReceipt" ADD CONSTRAINT "RenderReceipt_runId_fkey" FOREIGN KEY ("runId") REFERENCES "BehaviorRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountMemoryState" ADD CONSTRAINT "AccountMemoryState_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MemoryEntry" ADD CONSTRAINT "MemoryEntry_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MemoryEntry" ADD CONSTRAINT "MemoryEntry_petId_fkey" FOREIGN KEY ("petId") REFERENCES "Pet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MemoryRelation" ADD CONSTRAINT "MemoryRelation_evidenceMemoryId_fkey" FOREIGN KEY ("evidenceMemoryId") REFERENCES "MemoryEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProfileChangeProposal" ADD CONSTRAINT "ProfileChangeProposal_evidenceMemoryId_fkey" FOREIGN KEY ("evidenceMemoryId") REFERENCES "MemoryEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationJob" ADD CONSTRAINT "GenerationJob_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationJob" ADD CONSTRAINT "GenerationJob_petId_fkey" FOREIGN KEY ("petId") REFERENCES "Pet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerationJob" ADD CONSTRAINT "GenerationJob_appearanceVersionId_fkey" FOREIGN KEY ("appearanceVersionId") REFERENCES "AppearanceVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Domain invariants that Prisma cannot express.
CREATE UNIQUE INDEX "ActionExecution_one_active" ON "ActionExecution" ("petId") WHERE status = 'active';
CREATE UNIQUE INDEX "MemoryEntry_active_key" ON "MemoryEntry" ("accountId", "scopeOwnerKey", "canonicalKey") WHERE status = 'active';
ALTER TABLE "MemoryEntry" ADD CONSTRAINT "MemoryEntry_scope" CHECK (
  (scope='user' AND "petId" IS NULL AND "scopeOwnerKey"='user:' || "accountId"::text) OR
  (scope IN ('pet','relationship') AND "petId" IS NOT NULL AND "scopeOwnerKey"=scope || ':' || "petId"::text)
);
ALTER TABLE "MemoryEntry" ADD CONSTRAINT "MemoryEntry_kind" CHECK (kind IN ('fact','preference','event','profile_fact'));
ALTER TABLE "BehaviorHourPlan" ADD CONSTRAINT "BehaviorHourPlan_count" CHECK (count BETWEEN 0 AND 3 AND (partial OR count>=1) AND dispatched BETWEEN 0 AND count);
ALTER TABLE "BehaviorScheduleSlot" ADD CONSTRAINT "BehaviorSlot_times" CHECK ("expiresAt">"plannedAt");
ALTER TABLE "BehaviorScheduleSlot" ADD CONSTRAINT "BehaviorSlot_status" CHECK (status IN ('pending','leased','dispatched','completed','expired','cancelled','unknown'));
ALTER TABLE "ActionExecution" ADD CONSTRAINT "ActionExecution_times" CHECK ("endsAt">"startedAt");
ALTER TABLE "ActionExecution" ADD CONSTRAINT "ActionExecution_status" CHECK (status IN ('active','completed','interrupted','cancelled','failed'));
ALTER TABLE "GenerationBudget" ADD CONSTRAINT "GenerationBudget_nonnegative" CHECK ("reservedFen">=0 AND "spentFen">=0);
ALTER TABLE "GenerationJob" ADD CONSTRAINT "GenerationJob_cost" CHECK ("reservedFen">=0 AND ("chargedFen" IS NULL OR "chargedFen">=0));
ALTER TABLE "ProfileChangeProposal" ADD CONSTRAINT "ProfileChangeProposal_delta" CHECK (abs(delta)<=0.05 AND delta<>0 AND "traitKey" IN ('curiosity','sociability','sensitivity'));
ALTER TABLE "LifeEvent" ADD CONSTRAINT "LifeEvent_account_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"(id) ON DELETE RESTRICT;
ALTER TABLE "LifeEvent" ADD CONSTRAINT "LifeEvent_pet_fkey" FOREIGN KEY ("petId") REFERENCES "Pet"(id) ON DELETE RESTRICT;
ALTER TABLE "MemoryRelation" ADD CONSTRAINT "MemoryRelation_subject_owner" FOREIGN KEY ("subjectId","accountId") REFERENCES "MemoryEntity"(id,"accountId") ON DELETE RESTRICT;
ALTER TABLE "MemoryRelation" ADD CONSTRAINT "MemoryRelation_object_owner" FOREIGN KEY ("objectId","accountId") REFERENCES "MemoryEntity"(id,"accountId") ON DELETE RESTRICT;
ALTER TABLE "MemoryRelation" ADD CONSTRAINT "MemoryRelation_pet_fkey" FOREIGN KEY ("petId") REFERENCES "Pet"(id) ON DELETE RESTRICT;
ALTER TABLE "ProfileChangeProposal" ADD CONSTRAINT "ProfileProposal_pet_fkey" FOREIGN KEY ("petId") REFERENCES "Pet"(id) ON DELETE RESTRICT;
ALTER TABLE "CompanionToolCall" ADD CONSTRAINT "CompanionToolCall_turn_fkey" FOREIGN KEY ("turnId") REFERENCES "ChatTurn"(id) ON DELETE RESTRICT;
ALTER TABLE "BehaviorRun" ADD CONSTRAINT "BehaviorRun_turn_fkey" FOREIGN KEY ("turnId") REFERENCES "ChatTurn"(id) ON DELETE RESTRICT;
