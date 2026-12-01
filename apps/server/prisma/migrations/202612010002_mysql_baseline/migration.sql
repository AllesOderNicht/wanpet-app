-- CreateTable
CREATE TABLE `Account` (
    `id` CHAR(36) NOT NULL,
    `email` VARCHAR(254) NULL,
    `username` VARCHAR(32) NOT NULL,
    `passwordHash` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `Account_email_key`(`email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Session` (
    `id` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `tokenHash` CHAR(64) NOT NULL,
    `expiresAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `Session_tokenHash_key`(`tokenHash`),
    INDEX `Session_accountId_idx`(`accountId`),
    INDEX `Session_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Player` (
    `id` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `activePetId` CHAR(36) NULL,

    UNIQUE INDEX `Player_accountId_key`(`accountId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Pet` (
    `id` CHAR(36) NOT NULL,
    `playerId` CHAR(36) NOT NULL,
    `speciesId` VARCHAR(191) NOT NULL,
    `nickname` VARCHAR(191) NOT NULL,

    INDEX `Pet_playerId_idx`(`playerId`),
    UNIQUE INDEX `Pet_id_playerId_key`(`id`, `playerId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PetTemperamentSnapshot` (
    `id` BIGINT NOT NULL AUTO_INCREMENT,
    `petId` CHAR(36) NOT NULL,
    `effectiveAt` DATETIME(3) NOT NULL,
    `curiosity` DOUBLE NOT NULL,
    `sociability` DOUBLE NOT NULL,
    `sensitivity` DOUBLE NOT NULL,

    INDEX `PetTemperamentSnapshot_petId_effectiveAt_id_idx`(`petId`, `effectiveAt`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PetProfile` (
    `petId` CHAR(36) NOT NULL,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `description` VARCHAR(500) NOT NULL DEFAULT '',
    `voice` VARCHAR(16) NOT NULL DEFAULT 'gentle',
    `temperament` JSON NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`petId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ChatRoom` (
    `petId` CHAR(36) NOT NULL,
    `epoch` INTEGER NOT NULL DEFAULT 0,
    `needsReindex` BOOLEAN NOT NULL DEFAULT false,
    `utteranceRevision` INTEGER NOT NULL DEFAULT 0,
    `latestUtteranceId` CHAR(36) NULL,

    PRIMARY KEY (`petId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ChatTurn` (
    `id` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `sessionId` CHAR(36) NULL,
    `origin` VARCHAR(191) NOT NULL DEFAULT 'user',
    `utteranceMode` VARCHAR(191) NULL,
    `utteranceRunId` CHAR(36) NULL,
    `handledAt` DATETIME(3) NULL,
    `surface` VARCHAR(191) NOT NULL DEFAULT 'interior',
    `epoch` INTEGER NOT NULL,
    `userText` LONGTEXT NOT NULL,
    `reply` LONGTEXT NOT NULL DEFAULT (''),
    `status` VARCHAR(191) NOT NULL DEFAULT 'queued',
    `error` VARCHAR(191) NULL,
    `attempt` INTEGER NOT NULL DEFAULT 1,
    `hidden` BOOLEAN NOT NULL DEFAULT false,
    `invitation` JSON NULL,
    `memoryStatus` VARCHAR(191) NOT NULL DEFAULT 'ready',
    `memoryRevision` INTEGER NOT NULL DEFAULT 0,
    `memoryEpoch` INTEGER NOT NULL DEFAULT 0,
    `memorySuppressed` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `imageRoll` INTEGER NOT NULL DEFAULT 100,
    `imageIntent` BOOLEAN NOT NULL DEFAULT false,

    UNIQUE INDEX `ChatTurn_utteranceRunId_key`(`utteranceRunId`),
    INDEX `ChatTurn_petId_createdAt_idx`(`petId`, `createdAt`),
    UNIQUE INDEX `ChatTurn_petId_id_key`(`petId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ChatEvent` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `turnId` CHAR(36) NOT NULL,
    `type` VARCHAR(191) NOT NULL,
    `data` JSON NOT NULL,

    INDEX `ChatEvent_turnId_id_idx`(`turnId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `LongMemory` (
    `id` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `text` LONGTEXT COLLATE utf8mb4_unicode_ci NOT NULL,
    `sourceTurnId` CHAR(36) NULL,
    `providerId` VARCHAR(191) NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `LongMemory_petId_active_idx`(`petId`, `active`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `MemoryTask` (
    `turnId` CHAR(36) NOT NULL,
    `epoch` INTEGER NOT NULL,
    `generation` INTEGER NOT NULL DEFAULT 0,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `nextAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`turnId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `MemoryGarbage` (
    `scope` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`scope`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `SpeechJob` (
    `id` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'queued',
    `text` LONGTEXT COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT (''),
    `error` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `SpeechJob_accountId_createdAt_idx`(`accountId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ChatUsage` (
    `accountId` CHAR(36) NOT NULL,
    `day` VARCHAR(191) NOT NULL,
    `turns` INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (`accountId`, `day`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PetLife` (
    `petId` CHAR(36) NOT NULL,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `state` JSON NOT NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`petId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Inventory` (
    `playerId` CHAR(36) NOT NULL,
    `itemId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,

    PRIMARY KEY (`playerId`, `itemId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `StarterGrant` (
    `playerId` CHAR(36) NOT NULL,
    `configVersion` VARCHAR(191) NOT NULL,
    `items` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`playerId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `IdempotencyRecord` (
    `accountId` CHAR(36) NOT NULL,
    `operation` VARCHAR(191) NOT NULL,
    `key` VARCHAR(128) NOT NULL,
    `requestHash` CHAR(64) NOT NULL,
    `status` INTEGER NOT NULL,
    `response` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`accountId`, `operation`, `key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `Trip` (
    `id` CHAR(36) NOT NULL,
    `playerId` CHAR(36) NOT NULL,
    `petId` CHAR(36) NULL,
    `configVersion` VARCHAR(191) NOT NULL,
    `destinationId` VARCHAR(191) NOT NULL,
    `loadout` JSON NOT NULL,
    `rewards` JSON NOT NULL,
    `startedAt` DATETIME(3) NOT NULL,
    `returnAt` DATETIME(3) NOT NULL,
    `claimedAt` DATETIME(3) NULL,
    `claimResponse` JSON NULL,

    INDEX `Trip_playerId_startedAt_idx`(`playerId`, `startedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `TripLedger` (
    `id` CHAR(36) NOT NULL,
    `tripId` CHAR(36) NOT NULL,
    `kind` ENUM('DEPARTURE', 'CLAIM') NOT NULL,
    `items` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `TripLedger_tripId_kind_key`(`tripId`, `kind`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `CollectionEntry` (
    `playerId` CHAR(36) NOT NULL,
    `itemId` VARCHAR(191) NOT NULL,
    `quantity` INTEGER NOT NULL,
    `firstCollectedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`playerId`, `itemId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `MediaAsset` (
    `id` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NULL,
    `turnId` CHAR(36) NULL,
    `kind` VARCHAR(191) NOT NULL,
    `width` INTEGER NOT NULL,
    `height` INTEGER NOT NULL,
    `bytes` INTEGER NOT NULL,
    `destination` VARCHAR(191) NULL,
    `appearance` VARCHAR(191) NULL,
    `theme` VARCHAR(191) NULL,
    `style` VARCHAR(191) NULL,
    `deletedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `MediaAsset_accountId_turnId_idx`(`accountId`, `turnId`),
    INDEX `MediaAsset_accountId_kind_destination_appearance_idx`(`accountId`, `kind`, `destination`, `appearance`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ImageJob` (
    `id` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `turnId` CHAR(36) NULL,
    `tripId` CHAR(36) NULL,
    `epoch` INTEGER NULL,
    `origin` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'queued',
    `prompt` LONGTEXT NOT NULL,
    `width` INTEGER NOT NULL DEFAULT 2048,
    `height` INTEGER NOT NULL DEFAULT 2048,
    `referenceIds` JSON NOT NULL,
    `destination` VARCHAR(191) NULL,
    `appearance` VARCHAR(191) NULL,
    `theme` VARCHAR(191) NULL,
    `style` VARCHAR(191) NULL,
    `imageId` CHAR(36) NULL,
    `error` VARCHAR(191) NULL,
    `attempt` INTEGER NOT NULL DEFAULT 1,
    `model` VARCHAR(191) NULL,
    `resultUrl` LONGTEXT NULL,
    `submittedAt` DATETIME(3) NULL,
    `nextAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `saveAttempts` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ImageJob_turnId_key`(`turnId`),
    UNIQUE INDEX `ImageJob_tripId_key`(`tripId`),
    INDEX `ImageJob_status_nextAt_idx`(`status`, `nextAt`),
    INDEX `ImageJob_accountId_createdAt_idx`(`accountId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ImageBudget` (
    `day` VARCHAR(10) NOT NULL,
    `usedFen` INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (`day`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ImageCharge` (
    `jobId` CHAR(36) NOT NULL,
    `attempt` INTEGER NOT NULL,
    `day` VARCHAR(10) NOT NULL,
    `amountFen` INTEGER NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'reserved',

    PRIMARY KEY (`jobId`, `attempt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ImageGift` (
    `petId` CHAR(36) NOT NULL,
    `day` VARCHAR(10) NOT NULL,
    `turnId` CHAR(36) NOT NULL,

    UNIQUE INDEX `ImageGift_turnId_key`(`turnId`),
    PRIMARY KEY (`petId`, `day`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `EnvironmentPreference` (
    `accountId` CHAR(36) NOT NULL,
    `revision` INTEGER NOT NULL DEFAULT 0,
    `consentRevision` INTEGER NOT NULL DEFAULT 0,
    `consent` VARCHAR(191) NOT NULL DEFAULT 'unset',
    `timezone` VARCHAR(80) NOT NULL DEFAULT 'UTC',
    `cityId` VARCHAR(191) NULL,
    `cityLabel` VARCHAR(191) NULL,
    `latitude` DOUBLE NULL,
    `longitude` DOUBLE NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`accountId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `CityWeather` (
    `cityId` VARCHAR(191) NOT NULL,
    `payload` JSON NOT NULL,
    `fetchedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`cityId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PetState` (
    `petId` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `state` JSON NOT NULL,
    `appearanceVersionId` CHAR(36) NOT NULL,
    `capabilityVersion` INTEGER NOT NULL DEFAULT 1,
    `executionId` CHAR(36) NULL,
    `decisionOwner` CHAR(36) NULL,
    `decisionUntil` DATETIME(3) NULL,
    `fencingToken` INTEGER NOT NULL DEFAULT 0,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `nextDecisionAt` DATETIME(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3) + INTERVAL 20 MINUTE),
    `scheduleToken` INTEGER NOT NULL DEFAULT 0,
    `scheduleLeaseUntil` DATETIME(3) NULL,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `PetState_executionId_key`(`executionId`),
    INDEX `PetState_enabled_nextDecisionAt_idx`(`enabled`, `nextDecisionAt`),
    UNIQUE INDEX `PetState_petId_accountId_key`(`petId`, `accountId`),
    PRIMARY KEY (`petId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ChatExpressionState` (
    `petId` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `sessionId` CHAR(36) NOT NULL,
    `turnId` CHAR(36) NOT NULL,
    `appearanceVersionId` CHAR(36) NOT NULL,
    `epoch` INTEGER NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'ready',
    `revision` INTEGER NOT NULL DEFAULT 1,
    `key` VARCHAR(191) NOT NULL DEFAULT 'calm',
    `label` VARCHAR(191) NOT NULL DEFAULT '安静陪伴',
    `expressionId` CHAR(36) NULL,
    `error` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ChatExpressionState_status_updatedAt_idx`(`status`, `updatedAt`),
    PRIMARY KEY (`petId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ChatExpressionDecision` (
    `turnId` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `sessionId` CHAR(36) NOT NULL,
    `appearanceVersionId` CHAR(36) NOT NULL,
    `epoch` INTEGER NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'queued',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `nextAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `choice` VARCHAR(191) NULL,
    `error` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ChatExpressionDecision_status_nextAt_idx`(`status`, `nextAt`),
    PRIMARY KEY (`turnId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ChatExpression` (
    `id` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `appearanceVersionId` CHAR(36) NOT NULL,
    `createdByTurnId` CHAR(36) NOT NULL,
    `sessionId` CHAR(36) NOT NULL,
    `epoch` INTEGER NOT NULL,
    `key` VARCHAR(191) NOT NULL,
    `label` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'queued',
    `frameIds` JSON NOT NULL,
    `frameDurationsMs` JSON NOT NULL,
    `quotaDay` VARCHAR(10) NOT NULL,
    `sourceUrl` LONGTEXT NULL,
    `error` VARCHAR(191) NULL,
    `submittedAt` DATETIME(3) NULL,
    `amountFen` INTEGER NOT NULL DEFAULT 0,
    `budgetDay` VARCHAR(10) NULL,
    `chargeStatus` VARCHAR(191) NOT NULL DEFAULT 'none',
    `deletedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ChatExpression_petId_appearanceVersionId_key_status_idx`(`petId`, `appearanceVersionId`, `key`, `status`),
    INDEX `ChatExpression_petId_quotaDay_idx`(`petId`, `quotaDay`),
    INDEX `ChatExpression_status_updatedAt_idx`(`status`, `updatedAt`),
    UNIQUE INDEX `ChatExpression_id_petId_appearanceVersionId_key`(`id`, `petId`, `appearanceVersionId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AppearanceVersion` (
    `id` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `referenceHash` CHAR(64) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `AppearanceVersion_petId_version_key`(`petId`, `version`),
    UNIQUE INDEX `AppearanceVersion_id_petId_key`(`id`, `petId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ContentVersion` (
    `id` CHAR(36) NOT NULL,
    `appearanceVersionId` CHAR(36) NOT NULL,
    `semanticKey` VARCHAR(120) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `label` VARCHAR(80) NOT NULL,
    `manifest` JSON NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'ready',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ContentVersion_appearanceVersionId_semanticKey_status_idx`(`appearanceVersionId`, `semanticKey`, `status`),
    UNIQUE INDEX `ContentVersion_id_appearanceVersionId_key`(`id`, `appearanceVersionId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AssetArtifact` (
    `id` CHAR(36) NOT NULL,
    `contentVersionId` CHAR(36) NOT NULL,
    `sha256` CHAR(64) NOT NULL,
    `bytes` INTEGER NOT NULL,
    `width` INTEGER NOT NULL,
    `height` INTEGER NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PetCapability` (
    `petId` CHAR(36) NOT NULL,
    `appearanceVersionId` CHAR(36) NOT NULL,
    `contentVersionId` CHAR(36) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,

    PRIMARY KEY (`petId`, `contentVersionId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ActionExecution` (
    `id` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `contentVersionId` CHAR(36) NOT NULL,
    `runId` CHAR(36) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `startedAt` DATETIME(3) NOT NULL,
    `endsAt` DATETIME(3) NOT NULL,
    `completedAt` DATETIME(3) NULL,
    `stateVersion` INTEGER NOT NULL,

    INDEX `ActionExecution_status_endsAt_idx`(`status`, `endsAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ActionEffectLedger` (
    `executionId` CHAR(36) NOT NULL,
    `phase` VARCHAR(191) NOT NULL,
    `effect` JSON NOT NULL,

    PRIMARY KEY (`executionId`, `phase`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `BehaviorHourPlan` (
    `id` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `hourStartUtc` DATETIME(3) NOT NULL,
    `count` INTEGER NOT NULL,
    `dispatched` INTEGER NOT NULL DEFAULT 0,
    `partial` BOOLEAN NOT NULL DEFAULT false,
    `algorithmVersion` VARCHAR(191) NOT NULL DEFAULT 'utc-strata-v1',

    UNIQUE INDEX `BehaviorHourPlan_petId_hourStartUtc_key`(`petId`, `hourStartUtc`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `BehaviorScheduleSlot` (
    `id` CHAR(36) NOT NULL,
    `planId` CHAR(36) NOT NULL,
    `ordinal` INTEGER NOT NULL,
    `plannedAt` DATETIME(3) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'pending',
    `leaseOwner` CHAR(36) NULL,
    `leaseUntil` DATETIME(3) NULL,
    `fencingToken` INTEGER NOT NULL DEFAULT 0,

    INDEX `BehaviorScheduleSlot_status_plannedAt_idx`(`status`, `plannedAt`),
    UNIQUE INDEX `BehaviorScheduleSlot_planId_ordinal_key`(`planId`, `ordinal`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `BehaviorRun` (
    `id` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `source` VARCHAR(191) NOT NULL,
    `sourceKey` VARCHAR(200) NOT NULL,
    `slotId` CHAR(36) NULL,
    `turnId` CHAR(36) NULL,
    `requestHash` CHAR(64) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'pending',
    `result` JSON NULL,
    `context` JSON NULL,
    `request` JSON NULL,
    `response` JSON NULL,
    `steps` JSON NULL,
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finishedAt` DATETIME(3) NULL,
    `traceExpiresAt` DATETIME(3) NULL,
    `timezone` VARCHAR(80) NOT NULL,
    `localDate` VARCHAR(10) NOT NULL,

    UNIQUE INDEX `BehaviorRun_slotId_key`(`slotId`),
    INDEX `BehaviorRun_petId_startedAt_idx`(`petId`, `startedAt`),
    INDEX `BehaviorRun_traceExpiresAt_idx`(`traceExpiresAt`),
    UNIQUE INDEX `BehaviorRun_accountId_sourceKey_key`(`accountId`, `sourceKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PetUtteranceJob` (
    `runId` CHAR(36) NOT NULL,
    `mode` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'queued',
    `context` JSON NULL,
    `leaseOwner` CHAR(36) NULL,
    `leaseUntil` DATETIME(3) NULL,
    `startedAt` DATETIME(3) NULL,
    `finishedAt` DATETIME(3) NULL,
    `error` VARCHAR(191) NULL,
    `usage` JSON NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `PetUtteranceJob_status_createdAt_idx`(`status`, `createdAt`),
    PRIMARY KEY (`runId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `RenderReceipt` (
    `id` CHAR(36) NOT NULL,
    `runId` CHAR(36) NOT NULL,
    `deviceSessionId` VARCHAR(120) NOT NULL,
    `executionId` CHAR(36) NOT NULL,
    `contentVersionId` CHAR(36) NOT NULL,
    `stateVersion` INTEGER NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `RenderReceipt_runId_deviceSessionId_kind_key`(`runId`, `deviceSessionId`, `kind`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `LifeEvent` (
    `id` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `eventKey` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `text` LONGTEXT COLLATE utf8mb4_unicode_ci NOT NULL,
    `timezone` VARCHAR(80) NOT NULL,
    `localDate` VARCHAR(10) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `LifeEvent_eventKey_key`(`eventKey`),
    INDEX `LifeEvent_accountId_petId_createdAt_idx`(`accountId`, `petId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `AccountMemoryState` (
    `accountId` CHAR(36) NOT NULL,
    `memoryRevision` INTEGER NOT NULL DEFAULT 0,
    `memoryEpoch` INTEGER NOT NULL DEFAULT 0,
    `preferredAddress` VARCHAR(80) NULL,

    PRIMARY KEY (`accountId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `MemoryEntry` (
    `sourceEventId` CHAR(36) NULL,
    `id` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `petId` CHAR(36) NULL,
    `scope` VARCHAR(191) NOT NULL,
    `scopeOwnerKey` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `canonicalKey` VARCHAR(180) NOT NULL,
    `text` VARCHAR(1000) NOT NULL,
    `sourceTurnId` CHAR(36) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `revision` INTEGER NOT NULL DEFAULT 1,
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `MemoryEntry_sourceEventId_key`(`sourceEventId`),
    INDEX `MemoryEntry_accountId_scopeOwnerKey_status_idx`(`accountId`, `scopeOwnerKey`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `MemoryEntity` (
    `id` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `scopeOwnerKey` VARCHAR(191) NOT NULL,
    `entityType` VARCHAR(191) NOT NULL,
    `canonicalName` VARCHAR(160) NOT NULL,

    UNIQUE INDEX `MemoryEntity_id_accountId_key`(`id`, `accountId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `MemoryRelation` (
    `id` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `subjectId` CHAR(36) NOT NULL,
    `predicate` VARCHAR(80) NOT NULL,
    `objectId` CHAR(36) NOT NULL,
    `evidenceMemoryId` CHAR(36) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'confirmed',
    `revision` INTEGER NOT NULL DEFAULT 1,
    `validFrom` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `validTo` DATETIME(3) NULL,

    UNIQUE INDEX `MemoryRelation_petId_subjectId_predicate_objectId_key`(`petId`, `subjectId`, `predicate`, `objectId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `ProfileChangeProposal` (
    `id` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `traitKey` VARCHAR(191) NOT NULL,
    `delta` DOUBLE NOT NULL,
    `evidenceMemoryId` CHAR(36) NOT NULL,
    `localDate` VARCHAR(10) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'pending',
    `appliedAt` DATETIME(3) NULL,

    UNIQUE INDEX `ProfileChangeProposal_petId_traitKey_evidenceMemoryId_key`(`petId`, `traitKey`, `evidenceMemoryId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `GenerationJob` (
    `id` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `appearanceVersionId` CHAR(36) NOT NULL,
    `createdByTurnId` CHAR(36) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `description` VARCHAR(1000) NOT NULL,
    `semanticKey` VARCHAR(120) NOT NULL,
    `dedupeKey` CHAR(64) NOT NULL,
    `workflowVersion` VARCHAR(191) NOT NULL DEFAULT 'held-pose-v1',
    `status` VARCHAR(191) NOT NULL DEFAULT 'queued',
    `error` VARCHAR(191) NULL,
    `outputContentVersionId` CHAR(36) NULL,
    `sourceUrl` LONGTEXT NULL,
    `sourceHash` CHAR(64) NULL,
    `reservedFen` INTEGER NOT NULL DEFAULT 0,
    `budgetDay` VARCHAR(10) NULL,
    `submittedAt` DATETIME(3) NULL,
    `chargedFen` INTEGER NULL,
    `nextAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `deadlineAt` DATETIME(3) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `GenerationJob_status_nextAt_idx`(`status`, `nextAt`),
    UNIQUE INDEX `GenerationJob_accountId_dedupeKey_key`(`accountId`, `dedupeKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `GenerationBudget` (
    `scope` VARCHAR(191) NOT NULL,
    `day` VARCHAR(10) NOT NULL,
    `reservedFen` INTEGER NOT NULL DEFAULT 0,
    `spentFen` INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (`scope`, `day`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `CompanionToolCall` (
    `turnId` CHAR(36) NOT NULL,
    `callId` VARCHAR(160) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `requestHash` CHAR(64) NOT NULL,
    `result` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`turnId`, `callId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PetStoryEvent` (
    `chatEvidenceWithdrawn` BOOLEAN NOT NULL DEFAULT false,
    `chatEvidenceBefore` DATETIME(3) NULL,
    `id` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `originRunId` CHAR(36) NOT NULL,
    `newsSourceId` VARCHAR(160) NULL,
    `consentRevision` INTEGER NOT NULL DEFAULT 0,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `status` VARCHAR(191) NOT NULL DEFAULT 'open',
    `draft` JSON NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `expiresAt` DATETIME(3) NOT NULL,
    `acceptedAt` DATETIME(3) NULL,
    `responseText` VARCHAR(500) NULL,
    `memoryEpoch` INTEGER NOT NULL,
    `outcome` JSON NULL,
    `leaseToken` CHAR(36) NULL,
    `leaseUntil` DATETIME(3) NULL,

    UNIQUE INDEX `PetStoryEvent_originRunId_key`(`originRunId`),
    INDEX `PetStoryEvent_status_expiresAt_idx`(`status`, `expiresAt`),
    INDEX `PetStoryEvent_petId_status_createdAt_idx`(`petId`, `status`, `createdAt`),
    INDEX `PetStoryEvent_petId_chatEvidenceBefore_idx`(`petId`, `chatEvidenceBefore`),
    UNIQUE INDEX `PetStoryEvent_petId_newsSourceId_key`(`petId`, `newsSourceId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PetStoryDraftJob` (
    `runId` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'queued',
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `PetStoryDraftJob_status_updatedAt_idx`(`status`, `updatedAt`),
    PRIMARY KEY (`runId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PetArtJob` (
    `id` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `month` INTEGER NOT NULL,
    `timezone` VARCHAR(100) NOT NULL,
    `description` LONGTEXT NOT NULL DEFAULT (''),
    `references` JSON NOT NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'queued',
    `error` VARCHAR(64) NULL,
    `notBefore` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `lease` CHAR(36) NULL,
    `attempt` INTEGER NOT NULL DEFAULT 0,
    `skillHash` CHAR(64) NULL,
    `baseImage` VARCHAR(191) NULL,
    `actionSheet` VARCHAR(191) NULL,
    `contextRevision` INTEGER NULL,
    `contextEpoch` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `PetArtJob_status_notBefore_idx`(`status`, `notBefore`),
    INDEX `PetArtJob_accountId_month_idx`(`accountId`, `month`),
    UNIQUE INDEX `PetArtJob_petId_month_key`(`petId`, `month`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PetArtEdition` (
    `appearanceVersionId` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `month` INTEGER NOT NULL,
    `contentVersionId` CHAR(36) NOT NULL,
    `posterId` CHAR(36) NOT NULL,
    `gifId` CHAR(36) NOT NULL,

    UNIQUE INDEX `PetArtEdition_contentVersionId_key`(`contentVersionId`),
    UNIQUE INDEX `PetArtEdition_petId_month_key`(`petId`, `month`),
    PRIMARY KEY (`appearanceVersionId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PetArtBlob` (
    `id` CHAR(36) NOT NULL,
    `accountId` CHAR(36) NOT NULL,
    `objectKey` VARCHAR(191) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PetLifetime` (
    `petId` CHAR(36) NOT NULL,
    `bornAt` DATETIME(3) NOT NULL,
    `birthTimezone` VARCHAR(80) NOT NULL,
    `origin` VARCHAR(191) NOT NULL,
    `birthPillars` JSON NULL,
    `anniversaryAt` DATETIME(3) NOT NULL,
    `nextAt` DATETIME(3) NOT NULL,
    `healthSeed` CHAR(36) NOT NULL,
    `settledHours` INTEGER NOT NULL DEFAULT 0,
    `month` INTEGER NOT NULL DEFAULT 1,
    `health` INTEGER NOT NULL DEFAULT 100,
    `fullnessUnits` INTEGER NOT NULL DEFAULT 10000,
    `portions` INTEGER NOT NULL DEFAULT 0,
    `nextForageAt` DATETIME(3) NULL,
    `nextTendAt` DATETIME(3) NULL,
    `diedAt` DATETIME(3) NULL,
    `deathReason` VARCHAR(191) NULL,

    INDEX `PetLifetime_diedAt_nextAt_idx`(`diedAt`, `nextAt`),
    PRIMARY KEY (`petId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PetLifeMonth` (
    `petId` CHAR(36) NOT NULL,
    `month` INTEGER NOT NULL,
    `startedAt` DATETIME(3) NOT NULL,
    `profile` JSON NOT NULL,

    PRIMARY KEY (`petId`, `month`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PetCareLedger` (
    `id` CHAR(36) NOT NULL,
    `petId` CHAR(36) NOT NULL,
    `source` VARCHAR(191) NOT NULL,
    `at` DATETIME(3) NOT NULL,
    `quantity` INTEGER NOT NULL,

    INDEX `PetCareLedger_petId_at_idx`(`petId`, `at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PetArtCall` (
    `id` CHAR(36) NOT NULL,
    `jobId` CHAR(36) NOT NULL,
    `step` VARCHAR(12) NOT NULL,
    `day` VARCHAR(10) NOT NULL,
    `reservedFen` INTEGER NOT NULL,
    `actualFen` INTEGER NULL,
    `reconciledAt` DATETIME(3) NULL,
    `status` VARCHAR(20) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finishedAt` DATETIME(3) NULL,

    INDEX `PetArtCall_day_status_idx`(`day`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `WorldBulletin` (
    `id` VARCHAR(191) NOT NULL,
    `source` VARCHAR(191) NOT NULL,
    `title` VARCHAR(320) NOT NULL,
    `url` VARCHAR(191) NOT NULL,
    `topic` VARCHAR(191) NOT NULL,
    `occurredAt` DATETIME(3) NOT NULL,
    `latitude` DOUBLE NULL,
    `longitude` DOUBLE NULL,

    INDEX `WorldBulletin_occurredAt_idx`(`occurredAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PetStoryEvidence` (
    `eventId` CHAR(36) NOT NULL,
    `memoryId` CHAR(36) NOT NULL,
    `revision` INTEGER NOT NULL,

    INDEX `PetStoryEvidence_memoryId_idx`(`memoryId`),
    PRIMARY KEY (`eventId`, `memoryId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- CreateTable
CREATE TABLE `PetStoryTurnEvidence` (
    `eventId` CHAR(36) NOT NULL,
    `turnId` CHAR(36) NOT NULL,

    INDEX `PetStoryTurnEvidence_turnId_idx`(`turnId`),
    PRIMARY KEY (`eventId`, `turnId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin;

-- AddForeignKey
ALTER TABLE `Session` ADD CONSTRAINT `Session_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Player` ADD CONSTRAINT `Player_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Pet` ADD CONSTRAINT `Pet_playerId_fkey` FOREIGN KEY (`playerId`) REFERENCES `Player`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PetProfile` ADD CONSTRAINT `PetProfile_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatRoom` ADD CONSTRAINT `ChatRoom_petId_latestUtteranceId_fkey` FOREIGN KEY (`petId`, `latestUtteranceId`) REFERENCES `ChatTurn`(`petId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatRoom` ADD CONSTRAINT `ChatRoom_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatTurn` ADD CONSTRAINT `ChatTurn_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `ChatRoom`(`petId`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatTurn` ADD CONSTRAINT `ChatTurn_utteranceRunId_fkey` FOREIGN KEY (`utteranceRunId`) REFERENCES `PetUtteranceJob`(`runId`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ChatEvent` ADD CONSTRAINT `ChatEvent_turnId_fkey` FOREIGN KEY (`turnId`) REFERENCES `ChatTurn`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LongMemory` ADD CONSTRAINT `LongMemory_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `ChatRoom`(`petId`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MemoryTask` ADD CONSTRAINT `MemoryTask_turnId_fkey` FOREIGN KEY (`turnId`) REFERENCES `ChatTurn`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PetLife` ADD CONSTRAINT `PetLife_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Inventory` ADD CONSTRAINT `Inventory_playerId_fkey` FOREIGN KEY (`playerId`) REFERENCES `Player`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `StarterGrant` ADD CONSTRAINT `StarterGrant_playerId_fkey` FOREIGN KEY (`playerId`) REFERENCES `Player`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `IdempotencyRecord` ADD CONSTRAINT `IdempotencyRecord_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Trip` ADD CONSTRAINT `Trip_playerId_fkey` FOREIGN KEY (`playerId`) REFERENCES `Player`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Trip` ADD CONSTRAINT `Trip_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `TripLedger` ADD CONSTRAINT `TripLedger_tripId_fkey` FOREIGN KEY (`tripId`) REFERENCES `Trip`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CollectionEntry` ADD CONSTRAINT `CollectionEntry_playerId_fkey` FOREIGN KEY (`playerId`) REFERENCES `Player`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MediaAsset` ADD CONSTRAINT `MediaAsset_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MediaAsset` ADD CONSTRAINT `MediaAsset_turnId_fkey` FOREIGN KEY (`turnId`) REFERENCES `ChatTurn`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ImageJob` ADD CONSTRAINT `ImageJob_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ImageJob` ADD CONSTRAINT `ImageJob_turnId_fkey` FOREIGN KEY (`turnId`) REFERENCES `ChatTurn`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ImageJob` ADD CONSTRAINT `ImageJob_tripId_fkey` FOREIGN KEY (`tripId`) REFERENCES `Trip`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ImageJob` ADD CONSTRAINT `ImageJob_imageId_fkey` FOREIGN KEY (`imageId`) REFERENCES `MediaAsset`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ImageCharge` ADD CONSTRAINT `ImageCharge_jobId_fkey` FOREIGN KEY (`jobId`) REFERENCES `ImageJob`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `EnvironmentPreference` ADD CONSTRAINT `EnvironmentPreference_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PetState` ADD CONSTRAINT `PetState_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PetState` ADD CONSTRAINT `PetState_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PetState` ADD CONSTRAINT `PetState_appearanceVersionId_fkey` FOREIGN KEY (`appearanceVersionId`) REFERENCES `AppearanceVersion`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PetState` ADD CONSTRAINT `PetState_executionId_fkey` FOREIGN KEY (`executionId`) REFERENCES `ActionExecution`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AppearanceVersion` ADD CONSTRAINT `AppearanceVersion_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ContentVersion` ADD CONSTRAINT `ContentVersion_appearanceVersionId_fkey` FOREIGN KEY (`appearanceVersionId`) REFERENCES `AppearanceVersion`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AssetArtifact` ADD CONSTRAINT `AssetArtifact_contentVersionId_fkey` FOREIGN KEY (`contentVersionId`) REFERENCES `ContentVersion`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PetCapability` ADD CONSTRAINT `PetCapability_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PetCapability` ADD CONSTRAINT `PetCapability_appearanceVersionId_fkey` FOREIGN KEY (`appearanceVersionId`) REFERENCES `AppearanceVersion`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PetCapability` ADD CONSTRAINT `PetCapability_contentVersionId_fkey` FOREIGN KEY (`contentVersionId`) REFERENCES `ContentVersion`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ActionExecution` ADD CONSTRAINT `ActionExecution_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ActionExecution` ADD CONSTRAINT `ActionExecution_contentVersionId_fkey` FOREIGN KEY (`contentVersionId`) REFERENCES `ContentVersion`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ActionEffectLedger` ADD CONSTRAINT `ActionEffectLedger_executionId_fkey` FOREIGN KEY (`executionId`) REFERENCES `ActionExecution`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BehaviorHourPlan` ADD CONSTRAINT `BehaviorHourPlan_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BehaviorScheduleSlot` ADD CONSTRAINT `BehaviorScheduleSlot_planId_fkey` FOREIGN KEY (`planId`) REFERENCES `BehaviorHourPlan`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BehaviorRun` ADD CONSTRAINT `BehaviorRun_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BehaviorRun` ADD CONSTRAINT `BehaviorRun_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BehaviorRun` ADD CONSTRAINT `BehaviorRun_slotId_fkey` FOREIGN KEY (`slotId`) REFERENCES `BehaviorScheduleSlot`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PetUtteranceJob` ADD CONSTRAINT `PetUtteranceJob_runId_fkey` FOREIGN KEY (`runId`) REFERENCES `BehaviorRun`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `RenderReceipt` ADD CONSTRAINT `RenderReceipt_runId_fkey` FOREIGN KEY (`runId`) REFERENCES `BehaviorRun`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `AccountMemoryState` ADD CONSTRAINT `AccountMemoryState_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MemoryEntry` ADD CONSTRAINT `MemoryEntry_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MemoryEntry` ADD CONSTRAINT `MemoryEntry_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MemoryRelation` ADD CONSTRAINT `MemoryRelation_evidenceMemoryId_fkey` FOREIGN KEY (`evidenceMemoryId`) REFERENCES `MemoryEntry`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProfileChangeProposal` ADD CONSTRAINT `ProfileChangeProposal_evidenceMemoryId_fkey` FOREIGN KEY (`evidenceMemoryId`) REFERENCES `MemoryEntry`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `GenerationJob` ADD CONSTRAINT `GenerationJob_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `GenerationJob` ADD CONSTRAINT `GenerationJob_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `GenerationJob` ADD CONSTRAINT `GenerationJob_appearanceVersionId_fkey` FOREIGN KEY (`appearanceVersionId`) REFERENCES `AppearanceVersion`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- Application transaction invariants
CREATE TABLE TransactionLock (name VARCHAR(32) PRIMARY KEY) ENGINE=InnoDB;
INSERT INTO TransactionLock VALUES ('pet-art'),('image'),('speech');
ALTER TABLE `Trip` ADD COLUMN `one_unclaimed` TINYINT GENERATED ALWAYS AS (IF(claimedAt IS NULL,1,NULL)) STORED, ADD UNIQUE INDEX `one_unclaimed_unique` (playerId,`one_unclaimed`);
ALTER TABLE `ChatTurn` ADD COLUMN `one_active` TINYINT GENERATED ALWAYS AS (IF(status IN ('queued','running'),1,NULL)) STORED, ADD UNIQUE INDEX `one_active_unique` (petId,`one_active`);
ALTER TABLE `ActionExecution` ADD COLUMN `one_active` TINYINT GENERATED ALWAYS AS (IF(status='active',1,NULL)) STORED, ADD UNIQUE INDEX `one_active_unique` (petId,`one_active`);
ALTER TABLE `MemoryEntry` ADD COLUMN `active_key` TINYINT GENERATED ALWAYS AS (IF(status='active',1,NULL)) STORED, ADD UNIQUE INDEX `active_key_unique` (accountId,scopeOwnerKey,canonicalKey,`active_key`);
ALTER TABLE `PetArtJob` ADD COLUMN `one_birth` TINYINT GENERATED ALWAYS AS (IF(month=1,1,NULL)) STORED, ADD UNIQUE INDEX `one_birth_unique` (accountId,`one_birth`);
ALTER TABLE `SpeechJob` ADD CONSTRAINT `SpeechJob_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(id);
ALTER TABLE `ChatUsage` ADD CONSTRAINT `ChatUsage_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(id);
ALTER TABLE `MemoryRelation` ADD CONSTRAINT `MemoryRelation_pet_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(id) ON DELETE RESTRICT;
ALTER TABLE `ProfileChangeProposal` ADD CONSTRAINT `ProfileProposal_pet_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(id) ON DELETE RESTRICT;
ALTER TABLE `CompanionToolCall` ADD CONSTRAINT `CompanionToolCall_turn_fkey` FOREIGN KEY (`turnId`) REFERENCES `ChatTurn`(id) ON DELETE RESTRICT;
ALTER TABLE `BehaviorRun` ADD CONSTRAINT `BehaviorRun_turn_fkey` FOREIGN KEY (`turnId`) REFERENCES `ChatTurn`(id) ON DELETE RESTRICT;
ALTER TABLE `LifeEvent` ADD CONSTRAINT `LifeEvent_account_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(id) ON DELETE RESTRICT;
ALTER TABLE `LifeEvent` ADD CONSTRAINT `LifeEvent_pet_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(id) ON DELETE RESTRICT;
ALTER TABLE `MemoryRelation` ADD CONSTRAINT `MemoryRelation_subject_owner` FOREIGN KEY (`subjectId`, `accountId`) REFERENCES `MemoryEntity`(id, `accountId`) ON DELETE RESTRICT;
ALTER TABLE `MemoryRelation` ADD CONSTRAINT `MemoryRelation_object_owner` FOREIGN KEY (`objectId`, `accountId`) REFERENCES `MemoryEntity`(id, `accountId`) ON DELETE RESTRICT;
ALTER TABLE `Player` ADD CONSTRAINT `Player_active_pet_owner` FOREIGN KEY (`activePetId`, id) REFERENCES `Pet`(id, `playerId`) ON DELETE RESTRICT;
ALTER TABLE `Trip` ADD CONSTRAINT `Trip_pet_owner` FOREIGN KEY (`petId`, `playerId`) REFERENCES `Pet`(id, `playerId`) ON DELETE RESTRICT;
ALTER TABLE `PetState` ADD CONSTRAINT `PetState_appearance_owner` FOREIGN KEY (`appearanceVersionId`, `petId`) REFERENCES `AppearanceVersion`(id, `petId`) ON DELETE RESTRICT;
ALTER TABLE `PetCapability` ADD CONSTRAINT `PetCapability_appearance_owner` FOREIGN KEY (`appearanceVersionId`, `petId`) REFERENCES `AppearanceVersion`(id, `petId`) ON DELETE RESTRICT;
ALTER TABLE `PetCapability` ADD CONSTRAINT `PetCapability_content_appearance` FOREIGN KEY (`contentVersionId`, `appearanceVersionId`) REFERENCES `ContentVersion`(id, `appearanceVersionId`) ON DELETE RESTRICT;
ALTER TABLE `GenerationJob` ADD CONSTRAINT `GenerationJob_appearance_owner` FOREIGN KEY (`appearanceVersionId`, `petId`) REFERENCES `AppearanceVersion`(id, `petId`) ON DELETE RESTRICT;
ALTER TABLE `ChatExpression` ADD CONSTRAINT `ChatExpression_pet_account_owner` FOREIGN KEY (`petId`, `accountId`) REFERENCES `PetState`(`petId`, `accountId`) ON DELETE RESTRICT;
ALTER TABLE `ChatExpression` ADD CONSTRAINT `ChatExpression_appearance_owner` FOREIGN KEY (`appearanceVersionId`, `petId`) REFERENCES `AppearanceVersion`(id, `petId`) ON DELETE RESTRICT;
ALTER TABLE `ChatExpression` ADD CONSTRAINT `ChatExpression_source_turn` FOREIGN KEY (`createdByTurnId`) REFERENCES `ChatTurn`(id) ON DELETE RESTRICT;
ALTER TABLE `ChatExpressionState` ADD CONSTRAINT `ChatExpressionState_pet_account_owner` FOREIGN KEY (`petId`, `accountId`) REFERENCES `PetState`(`petId`, `accountId`) ON DELETE RESTRICT;
ALTER TABLE `ChatExpressionState` ADD CONSTRAINT `ChatExpressionState_appearance_owner` FOREIGN KEY (`appearanceVersionId`, `petId`) REFERENCES `AppearanceVersion`(id, `petId`) ON DELETE RESTRICT;
ALTER TABLE `ChatExpressionState` ADD CONSTRAINT `ChatExpressionState_source_turn` FOREIGN KEY (`turnId`) REFERENCES `ChatTurn`(id) ON DELETE RESTRICT;
ALTER TABLE `ChatExpressionState` ADD CONSTRAINT `ChatExpressionState_expression_owner` FOREIGN KEY (`expressionId`, `petId`, `appearanceVersionId`) REFERENCES `ChatExpression`(id, `petId`, `appearanceVersionId`) ON DELETE RESTRICT;
ALTER TABLE `ChatExpressionDecision` ADD CONSTRAINT `ChatExpressionDecision_turnId_fkey` FOREIGN KEY (`turnId`) REFERENCES `ChatTurn`(id) ON DELETE RESTRICT;
ALTER TABLE `ChatExpressionDecision` ADD CONSTRAINT `ChatExpressionDecision_petId_accountId_fkey` FOREIGN KEY (`petId`, `accountId`) REFERENCES `PetState`(`petId`, `accountId`) ON DELETE RESTRICT;
ALTER TABLE `ChatExpressionDecision` ADD CONSTRAINT `ChatExpressionDecision_appearanceVersionId_petId_fkey` FOREIGN KEY (`appearanceVersionId`, `petId`) REFERENCES `AppearanceVersion`(id, `petId`) ON DELETE RESTRICT;
ALTER TABLE `PetLifetime` ADD CONSTRAINT `PetLifetime_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(id) ON DELETE RESTRICT;
ALTER TABLE `PetLifeMonth` ADD CONSTRAINT `PetLifeMonth_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `PetLifetime`(`petId`) ON DELETE RESTRICT;
ALTER TABLE `PetCareLedger` ADD CONSTRAINT `PetCareLedger_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `PetLifetime`(`petId`) ON DELETE RESTRICT;
ALTER TABLE `PetStoryEvent` ADD CONSTRAINT `PetStoryEvent_originRunId_fkey` FOREIGN KEY (`originRunId`) REFERENCES `BehaviorRun`(id);
ALTER TABLE `PetStoryEvent` ADD CONSTRAINT `PetStoryEvent_petId_accountId_fkey` FOREIGN KEY (`petId`, `accountId`) REFERENCES `PetState`(`petId`, `accountId`);
ALTER TABLE `PetStoryDraftJob` ADD CONSTRAINT `PetStoryDraftJob_runId_fkey` FOREIGN KEY (`runId`) REFERENCES `BehaviorRun`(id);
ALTER TABLE `PetStoryDraftJob` ADD CONSTRAINT `PetStoryDraftJob_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(id);
ALTER TABLE `MemoryEntry` ADD CONSTRAINT `MemoryEntry_sourceEventId_fkey` FOREIGN KEY (`sourceEventId`) REFERENCES `PetStoryEvent`(id);
ALTER TABLE `PetArtJob` ADD CONSTRAINT `PetArtJob_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(id);
ALTER TABLE `PetArtBlob` ADD CONSTRAINT `PetArtBlob_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(id);
ALTER TABLE `PetArtEdition` ADD CONSTRAINT `PetArtEdition_appearanceVersionId_fkey` FOREIGN KEY (`appearanceVersionId`) REFERENCES `AppearanceVersion`(id);
ALTER TABLE `PetArtEdition` ADD CONSTRAINT `PetArtEdition_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(id);
ALTER TABLE `PetArtEdition` ADD CONSTRAINT `PetArtEdition_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `Account`(id);
ALTER TABLE `PetArtEdition` ADD CONSTRAINT `PetArtEdition_contentVersionId_fkey` FOREIGN KEY (`contentVersionId`) REFERENCES `ContentVersion`(id);
ALTER TABLE `PetArtEdition` ADD CONSTRAINT `PetArtEdition_posterId_fkey` FOREIGN KEY (`posterId`) REFERENCES `PetArtBlob`(id);
ALTER TABLE `PetArtEdition` ADD CONSTRAINT `PetArtEdition_gifId_fkey` FOREIGN KEY (`gifId`) REFERENCES `PetArtBlob`(id);
ALTER TABLE `PetArtCall` ADD CONSTRAINT `PetArtCall_jobId_fkey` FOREIGN KEY (`jobId`) REFERENCES `PetArtJob`(id);
ALTER TABLE `PetStoryEvidence` ADD CONSTRAINT `PetStoryEvidence_eventId_fkey` FOREIGN KEY (`eventId`) REFERENCES `PetStoryEvent`(id);
ALTER TABLE `PetStoryEvidence` ADD CONSTRAINT `PetStoryEvidence_memoryId_fkey` FOREIGN KEY (`memoryId`) REFERENCES `MemoryEntry`(id);
ALTER TABLE `PetStoryTurnEvidence` ADD CONSTRAINT `PetStoryTurnEvidence_eventId_fkey` FOREIGN KEY (`eventId`) REFERENCES `PetStoryEvent`(id);
ALTER TABLE `PetStoryTurnEvidence` ADD CONSTRAINT `PetStoryTurnEvidence_turnId_fkey` FOREIGN KEY (`turnId`) REFERENCES `ChatTurn`(id);
ALTER TABLE `PetTemperamentSnapshot` ADD CONSTRAINT `PetTemperamentSnapshot_petId_fkey` FOREIGN KEY (`petId`) REFERENCES `Pet`(id);
CREATE TRIGGER `Inventory_validate_insert` BEFORE INSERT ON `Inventory` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`quantity` >= 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Inventory_quantity_nonnegative'; END IF;
END;
CREATE TRIGGER `Inventory_validate_update` BEFORE UPDATE ON `Inventory` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`quantity` >= 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Inventory_quantity_nonnegative'; END IF;
END;
CREATE TRIGGER `Player_validate_insert` BEFORE INSERT ON `Player` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`revision` >= 1)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Player_revision_positive'; END IF;
END;
CREATE TRIGGER `Player_validate_update` BEFORE UPDATE ON `Player` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`revision` >= 1)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Player_revision_positive'; END IF;
END;
CREATE TRIGGER `Trip_validate_insert` BEFORE INSERT ON `Trip` FOR EACH ROW
BEGIN
  IF NOT ((JSON_TYPE(NEW.`loadout`) = 'ARRAY')) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Trip_loadout_check'; END IF;
  IF NOT ((JSON_TYPE(NEW.`rewards`) = 'ARRAY')) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Trip_rewards_check'; END IF;
  IF NOT (((NEW.`returnAt` > NEW.`startedAt`) AND ((NEW.`claimedAt` IS NULL) OR (NEW.`claimedAt` >= NEW.`returnAt`)))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Trip_time_order'; END IF;
  IF NOT (((NEW.`claimedAt` IS NULL) = (NEW.`claimResponse` IS NULL))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Trip_claim_consistent'; END IF;
END;
CREATE TRIGGER `Trip_validate_update` BEFORE UPDATE ON `Trip` FOR EACH ROW
BEGIN
  IF NOT ((JSON_TYPE(NEW.`loadout`) = 'ARRAY')) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Trip_loadout_check'; END IF;
  IF NOT ((JSON_TYPE(NEW.`rewards`) = 'ARRAY')) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Trip_rewards_check'; END IF;
  IF NOT (((NEW.`returnAt` > NEW.`startedAt`) AND ((NEW.`claimedAt` IS NULL) OR (NEW.`claimedAt` >= NEW.`returnAt`)))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Trip_time_order'; END IF;
  IF NOT (((NEW.`claimedAt` IS NULL) = (NEW.`claimResponse` IS NULL))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Trip_claim_consistent'; END IF;
END;
CREATE TRIGGER `TripLedger_validate_insert` BEFORE INSERT ON `TripLedger` FOR EACH ROW
BEGIN
  IF NOT ((JSON_TYPE(NEW.`items`) = 'ARRAY')) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='TripLedger_items_check'; END IF;
END;
CREATE TRIGGER `TripLedger_validate_update` BEFORE UPDATE ON `TripLedger` FOR EACH ROW
BEGIN
  IF NOT ((JSON_TYPE(NEW.`items`) = 'ARRAY')) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='TripLedger_items_check'; END IF;
END;
CREATE TRIGGER `CollectionEntry_validate_insert` BEFORE INSERT ON `CollectionEntry` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`quantity` > 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='CollectionEntry_quantity_check'; END IF;
END;
CREATE TRIGGER `CollectionEntry_validate_update` BEFORE UPDATE ON `CollectionEntry` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`quantity` > 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='CollectionEntry_quantity_check'; END IF;
END;
CREATE TRIGGER `PetLife_validate_insert` BEFORE INSERT ON `PetLife` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`revision` > 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLife_revision_check'; END IF;
END;
CREATE TRIGGER `PetLife_validate_update` BEFORE UPDATE ON `PetLife` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`revision` > 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLife_revision_check'; END IF;
END;
CREATE TRIGGER `ChatTurn_validate_insert` BEFORE INSERT ON `ChatTurn` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`status` IN ('queued', 'running', 'completed', 'failed', 'cancelled'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ChatTurn_status_check'; END IF;
  IF NOT (((NEW.`imageRoll` >= 0) AND (NEW.`imageRoll` <= 100))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ChatTurn_image_roll'; END IF;
  IF NOT ((((NEW.`origin` = 'user') AND (NEW.`sessionId` IS NOT NULL) AND (NEW.`utteranceMode` IS NULL) AND (NEW.`utteranceRunId` IS NULL)) OR ((NEW.`origin` = 'pet') AND (NEW.`sessionId` IS NULL) AND (NEW.`utteranceMode` IN ('question', 'monologue', 'thought')) AND (NEW.`utteranceRunId` IS NOT NULL) AND (NEW.`userText` = '')))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ChatTurn_origin'; END IF;
END;
CREATE TRIGGER `ChatTurn_validate_update` BEFORE UPDATE ON `ChatTurn` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`status` IN ('queued', 'running', 'completed', 'failed', 'cancelled'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ChatTurn_status_check'; END IF;
  IF NOT (((NEW.`imageRoll` >= 0) AND (NEW.`imageRoll` <= 100))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ChatTurn_image_roll'; END IF;
  IF NOT ((((NEW.`origin` = 'user') AND (NEW.`sessionId` IS NOT NULL) AND (NEW.`utteranceMode` IS NULL) AND (NEW.`utteranceRunId` IS NULL)) OR ((NEW.`origin` = 'pet') AND (NEW.`sessionId` IS NULL) AND (NEW.`utteranceMode` IN ('question', 'monologue', 'thought')) AND (NEW.`utteranceRunId` IS NOT NULL) AND (NEW.`userText` = '')))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ChatTurn_origin'; END IF;
END;
CREATE TRIGGER `MediaAsset_validate_insert` BEFORE INSERT ON `MediaAsset` FOR EACH ROW
BEGIN
  IF NOT (((NEW.`width` > 0) AND (NEW.`height` > 0) AND (NEW.`bytes` > 0))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='MediaAsset_shape'; END IF;
  IF NOT (NEW.`accountId` IS NOT NULL AND (NEW.`kind` IN ('upload','chat') OR (NEW.`kind`='postcard' AND NEW.`turnId` IS NULL AND NEW.`destination` IS NOT NULL AND NEW.`appearance` IS NOT NULL AND NEW.`theme` IS NOT NULL AND NEW.`style` IS NOT NULL))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='MediaAsset_owner'; END IF;
END;
CREATE TRIGGER `MediaAsset_validate_update` BEFORE UPDATE ON `MediaAsset` FOR EACH ROW
BEGIN
  IF NOT (((NEW.`width` > 0) AND (NEW.`height` > 0) AND (NEW.`bytes` > 0))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='MediaAsset_shape'; END IF;
  IF NOT (NEW.`accountId` IS NOT NULL AND (NEW.`kind` IN ('upload','chat') OR (NEW.`kind`='postcard' AND NEW.`turnId` IS NULL AND NEW.`destination` IS NOT NULL AND NEW.`appearance` IS NOT NULL AND NEW.`theme` IS NOT NULL AND NEW.`style` IS NOT NULL))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='MediaAsset_owner'; END IF;
END;
CREATE TRIGGER `ImageJob_validate_insert` BEFORE INSERT ON `ImageJob` FOR EACH ROW
BEGIN
  IF NOT ((((NEW.`origin` = 'postcard') AND (NEW.`tripId` IS NOT NULL) AND (NEW.`turnId` IS NULL)) OR ((NEW.`origin` IN ('request', 'proposal', 'gift')) AND (NEW.`turnId` IS NOT NULL) AND (NEW.`tripId` IS NULL) AND (NEW.`epoch` IS NOT NULL)))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ImageJob_origin'; END IF;
  IF NOT ((NEW.`status` IN ('proposed', 'queued', 'submitted', 'saving', 'completed', 'failed', 'unknown', 'cancelled', 'fallback'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ImageJob_status'; END IF;
  IF NOT (((NEW.`attempt` > 0) AND (JSON_LENGTH(NEW.`referenceIds`) <= 4))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ImageJob_attempt'; END IF;
  IF NOT ((((NEW.`width` >= 1) AND (NEW.`width` <= 8192)) AND ((NEW.`height` >= 1) AND (NEW.`height` <= 8192)))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ImageJob_dimensions'; END IF;
END;
CREATE TRIGGER `ImageJob_validate_update` BEFORE UPDATE ON `ImageJob` FOR EACH ROW
BEGIN
  IF NOT ((((NEW.`origin` = 'postcard') AND (NEW.`tripId` IS NOT NULL) AND (NEW.`turnId` IS NULL)) OR ((NEW.`origin` IN ('request', 'proposal', 'gift')) AND (NEW.`turnId` IS NOT NULL) AND (NEW.`tripId` IS NULL) AND (NEW.`epoch` IS NOT NULL)))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ImageJob_origin'; END IF;
  IF NOT ((NEW.`status` IN ('proposed', 'queued', 'submitted', 'saving', 'completed', 'failed', 'unknown', 'cancelled', 'fallback'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ImageJob_status'; END IF;
  IF NOT (((NEW.`attempt` > 0) AND (JSON_LENGTH(NEW.`referenceIds`) <= 4))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ImageJob_attempt'; END IF;
  IF NOT ((((NEW.`width` >= 1) AND (NEW.`width` <= 8192)) AND ((NEW.`height` >= 1) AND (NEW.`height` <= 8192)))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ImageJob_dimensions'; END IF;
END;
CREATE TRIGGER `ImageBudget_validate_insert` BEFORE INSERT ON `ImageBudget` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`usedFen` >= 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ImageBudget_usedFen_check'; END IF;
END;
CREATE TRIGGER `ImageBudget_validate_update` BEFORE UPDATE ON `ImageBudget` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`usedFen` >= 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ImageBudget_usedFen_check'; END IF;
END;
CREATE TRIGGER `ImageCharge_validate_insert` BEFORE INSERT ON `ImageCharge` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`amountFen` > 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ImageCharge_amountFen_check'; END IF;
  IF NOT ((NEW.`status` IN ('reserved', 'charged', 'uncertain', 'released'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ImageCharge_status_check'; END IF;
END;
CREATE TRIGGER `ImageCharge_validate_update` BEFORE UPDATE ON `ImageCharge` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`amountFen` > 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ImageCharge_amountFen_check'; END IF;
  IF NOT ((NEW.`status` IN ('reserved', 'charged', 'uncertain', 'released'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ImageCharge_status_check'; END IF;
END;
CREATE TRIGGER `PetProfile_validate_insert` BEFORE INSERT ON `PetProfile` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`revision` > 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetProfile_revision_check'; END IF;
  IF NOT (((NEW.`voice`) IN ('gentle', 'playful', 'quiet'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetProfile_voice_check'; END IF;
END;
CREATE TRIGGER `PetProfile_validate_update` BEFORE UPDATE ON `PetProfile` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`revision` > 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetProfile_revision_check'; END IF;
  IF NOT (((NEW.`voice`) IN ('gentle', 'playful', 'quiet'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetProfile_voice_check'; END IF;
END;
CREATE TRIGGER `MemoryEntry_validate_insert` BEFORE INSERT ON `MemoryEntry` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`scope`='user' AND NEW.`petId` IS NULL AND NEW.`scopeOwnerKey`=CONCAT('user:',NEW.`accountId`)) OR (NEW.`scope` IN ('pet','relationship') AND NEW.`petId` IS NOT NULL AND NEW.`scopeOwnerKey`=CONCAT(NEW.`scope`,':',NEW.`petId`))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='MemoryEntry_scope'; END IF;
  IF NOT ((NEW.`kind` IN ('fact', 'preference', 'event', 'profile_fact'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='MemoryEntry_kind'; END IF;
END;
CREATE TRIGGER `MemoryEntry_validate_update` BEFORE UPDATE ON `MemoryEntry` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`scope`='user' AND NEW.`petId` IS NULL AND NEW.`scopeOwnerKey`=CONCAT('user:',NEW.`accountId`)) OR (NEW.`scope` IN ('pet','relationship') AND NEW.`petId` IS NOT NULL AND NEW.`scopeOwnerKey`=CONCAT(NEW.`scope`,':',NEW.`petId`))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='MemoryEntry_scope'; END IF;
  IF NOT ((NEW.`kind` IN ('fact', 'preference', 'event', 'profile_fact'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='MemoryEntry_kind'; END IF;
END;
CREATE TRIGGER `BehaviorHourPlan_validate_insert` BEFORE INSERT ON `BehaviorHourPlan` FOR EACH ROW
BEGIN
  IF NOT ((((NEW.`count` >= 0) AND (NEW.`count` <= 3)) AND (NEW.`partial` OR (NEW.`count` >= 1)) AND ((NEW.`dispatched` >= 0) AND (NEW.`dispatched` <= NEW.`count`)))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='BehaviorHourPlan_count'; END IF;
END;
CREATE TRIGGER `BehaviorHourPlan_validate_update` BEFORE UPDATE ON `BehaviorHourPlan` FOR EACH ROW
BEGIN
  IF NOT ((((NEW.`count` >= 0) AND (NEW.`count` <= 3)) AND (NEW.`partial` OR (NEW.`count` >= 1)) AND ((NEW.`dispatched` >= 0) AND (NEW.`dispatched` <= NEW.`count`)))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='BehaviorHourPlan_count'; END IF;
END;
CREATE TRIGGER `BehaviorScheduleSlot_validate_insert` BEFORE INSERT ON `BehaviorScheduleSlot` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`expiresAt` > NEW.`plannedAt`)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='BehaviorSlot_times'; END IF;
  IF NOT ((NEW.`status` IN ('pending', 'leased', 'dispatched', 'completed', 'expired', 'cancelled', 'unknown'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='BehaviorSlot_status'; END IF;
END;
CREATE TRIGGER `BehaviorScheduleSlot_validate_update` BEFORE UPDATE ON `BehaviorScheduleSlot` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`expiresAt` > NEW.`plannedAt`)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='BehaviorSlot_times'; END IF;
  IF NOT ((NEW.`status` IN ('pending', 'leased', 'dispatched', 'completed', 'expired', 'cancelled', 'unknown'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='BehaviorSlot_status'; END IF;
END;
CREATE TRIGGER `ActionExecution_validate_insert` BEFORE INSERT ON `ActionExecution` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`endsAt` > NEW.`startedAt`)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ActionExecution_times'; END IF;
  IF NOT ((NEW.`status` IN ('active', 'completed', 'interrupted', 'cancelled', 'failed'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ActionExecution_status'; END IF;
END;
CREATE TRIGGER `ActionExecution_validate_update` BEFORE UPDATE ON `ActionExecution` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`endsAt` > NEW.`startedAt`)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ActionExecution_times'; END IF;
  IF NOT ((NEW.`status` IN ('active', 'completed', 'interrupted', 'cancelled', 'failed'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ActionExecution_status'; END IF;
END;
CREATE TRIGGER `GenerationBudget_validate_insert` BEFORE INSERT ON `GenerationBudget` FOR EACH ROW
BEGIN
  IF NOT (((NEW.`reservedFen` >= 0) AND (NEW.`spentFen` >= 0))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='GenerationBudget_nonnegative'; END IF;
END;
CREATE TRIGGER `GenerationBudget_validate_update` BEFORE UPDATE ON `GenerationBudget` FOR EACH ROW
BEGIN
  IF NOT (((NEW.`reservedFen` >= 0) AND (NEW.`spentFen` >= 0))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='GenerationBudget_nonnegative'; END IF;
END;
CREATE TRIGGER `GenerationJob_validate_insert` BEFORE INSERT ON `GenerationJob` FOR EACH ROW
BEGIN
  IF NOT (((NEW.`reservedFen` >= 0) AND ((NEW.`chargedFen` IS NULL) OR (NEW.`chargedFen` >= 0)))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='GenerationJob_cost'; END IF;
END;
CREATE TRIGGER `GenerationJob_validate_update` BEFORE UPDATE ON `GenerationJob` FOR EACH ROW
BEGIN
  IF NOT (((NEW.`reservedFen` >= 0) AND ((NEW.`chargedFen` IS NULL) OR (NEW.`chargedFen` >= 0)))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='GenerationJob_cost'; END IF;
END;
CREATE TRIGGER `ProfileChangeProposal_validate_insert` BEFORE INSERT ON `ProfileChangeProposal` FOR EACH ROW
BEGIN
  IF NOT (((abs(NEW.`delta`) <= (0.05)) AND (NEW.`delta` <> (0)) AND (NEW.`traitKey` IN ('curiosity', 'sociability', 'sensitivity')))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ProfileChangeProposal_delta'; END IF;
END;
CREATE TRIGGER `ProfileChangeProposal_validate_update` BEFORE UPDATE ON `ProfileChangeProposal` FOR EACH ROW
BEGIN
  IF NOT (((abs(NEW.`delta`) <= (0.05)) AND (NEW.`delta` <> (0)) AND (NEW.`traitKey` IN ('curiosity', 'sociability', 'sensitivity')))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ProfileChangeProposal_delta'; END IF;
END;
CREATE TRIGGER `MemoryRelation_validate_insert` BEFORE INSERT ON `MemoryRelation` FOR EACH ROW
BEGIN
  IF NOT (((NEW.`validTo` IS NULL) OR (NEW.`validTo` >= NEW.`validFrom`))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='MemoryRelation_interval'; END IF;
END;
CREATE TRIGGER `MemoryRelation_validate_update` BEFORE UPDATE ON `MemoryRelation` FOR EACH ROW
BEGIN
  IF NOT (((NEW.`validTo` IS NULL) OR (NEW.`validTo` >= NEW.`validFrom`))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='MemoryRelation_interval'; END IF;
END;
CREATE TRIGGER `ChatExpression_validate_insert` BEFORE INSERT ON `ChatExpression` FOR EACH ROW
BEGIN
  IF NOT (JSON_LENGTH(NEW.`frameIds`)=JSON_LENGTH(NEW.`frameDurationsMs`) AND JSON_LENGTH(NEW.`frameIds`)<=120 AND JSON_SCHEMA_VALID('{"type":"array","items":{"type":"integer","minimum":1}}',NEW.`frameDurationsMs`)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ChatExpression_frame_timing'; END IF;
  IF NOT ((NEW.`amountFen` >= 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ChatExpression_charge'; END IF;
END;
CREATE TRIGGER `ChatExpression_validate_update` BEFORE UPDATE ON `ChatExpression` FOR EACH ROW
BEGIN
  IF NOT (JSON_LENGTH(NEW.`frameIds`)=JSON_LENGTH(NEW.`frameDurationsMs`) AND JSON_LENGTH(NEW.`frameIds`)<=120 AND JSON_SCHEMA_VALID('{"type":"array","items":{"type":"integer","minimum":1}}',NEW.`frameDurationsMs`)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ChatExpression_frame_timing'; END IF;
  IF NOT ((NEW.`amountFen` >= 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ChatExpression_charge'; END IF;
END;
CREATE TRIGGER `PetUtteranceJob_validate_insert` BEFORE INSERT ON `PetUtteranceJob` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`mode` IN ('question', 'monologue', 'thought'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetUtteranceJob_mode'; END IF;
  IF NOT ((NEW.`status` IN ('queued', 'generating', 'completed', 'cancelled', 'failed', 'unknown'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetUtteranceJob_status'; END IF;
END;
CREATE TRIGGER `PetUtteranceJob_validate_update` BEFORE UPDATE ON `PetUtteranceJob` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`mode` IN ('question', 'monologue', 'thought'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetUtteranceJob_mode'; END IF;
  IF NOT ((NEW.`status` IN ('queued', 'generating', 'completed', 'cancelled', 'failed', 'unknown'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetUtteranceJob_status'; END IF;
END;
CREATE TRIGGER `ChatExpressionDecision_validate_insert` BEFORE INSERT ON `ChatExpressionDecision` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`status` IN ('queued', 'running', 'ready', 'superseded', 'obsolete', 'failed'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ChatExpressionDecision_status_check'; END IF;
  IF NOT ((NEW.`attempts` >= 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ChatExpressionDecision_attempts_check'; END IF;
END;
CREATE TRIGGER `ChatExpressionDecision_validate_update` BEFORE UPDATE ON `ChatExpressionDecision` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`status` IN ('queued', 'running', 'ready', 'superseded', 'obsolete', 'failed'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ChatExpressionDecision_status_check'; END IF;
  IF NOT ((NEW.`attempts` >= 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='ChatExpressionDecision_attempts_check'; END IF;
END;
CREATE TRIGGER `PetLifetime_validate_insert` BEFORE INSERT ON `PetLifetime` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`origin` IN ('birth', 'legacy'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifetime_origin_check'; END IF;
  IF NOT ((NEW.`settledHours` >= 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifetime_settledHours_check'; END IF;
  IF NOT (((NEW.`month` >= 1) AND (NEW.`month` <= 12))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifetime_month_check'; END IF;
  IF NOT (((NEW.`health` >= 0) AND (NEW.`health` <= 100))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifetime_health_check'; END IF;
  IF NOT (((NEW.`fullnessUnits` >= 0) AND (NEW.`fullnessUnits` <= 10000))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifetime_fullnessUnits_check'; END IF;
  IF NOT ((NEW.`portions` >= 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifetime_portions_check'; END IF;
  IF NOT ((NEW.`deathReason` IN ('old_age', 'hunger', 'illness'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifetime_deathReason_check'; END IF;
  IF NOT (((NEW.`diedAt` IS NULL) = (NEW.`deathReason` IS NULL))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifetime_check'; END IF;
END;
CREATE TRIGGER `PetLifetime_validate_update` BEFORE UPDATE ON `PetLifetime` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`origin` IN ('birth', 'legacy'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifetime_origin_check'; END IF;
  IF NOT ((NEW.`settledHours` >= 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifetime_settledHours_check'; END IF;
  IF NOT (((NEW.`month` >= 1) AND (NEW.`month` <= 12))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifetime_month_check'; END IF;
  IF NOT (((NEW.`health` >= 0) AND (NEW.`health` <= 100))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifetime_health_check'; END IF;
  IF NOT (((NEW.`fullnessUnits` >= 0) AND (NEW.`fullnessUnits` <= 10000))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifetime_fullnessUnits_check'; END IF;
  IF NOT ((NEW.`portions` >= 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifetime_portions_check'; END IF;
  IF NOT ((NEW.`deathReason` IN ('old_age', 'hunger', 'illness'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifetime_deathReason_check'; END IF;
  IF NOT (((NEW.`diedAt` IS NULL) = (NEW.`deathReason` IS NULL))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifetime_check'; END IF;
END;
CREATE TRIGGER `PetLifeMonth_validate_insert` BEFORE INSERT ON `PetLifeMonth` FOR EACH ROW
BEGIN
  IF NOT (((NEW.`month` >= 1) AND (NEW.`month` <= 12))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifeMonth_month_check'; END IF;
END;
CREATE TRIGGER `PetLifeMonth_validate_update` BEFORE UPDATE ON `PetLifeMonth` FOR EACH ROW
BEGIN
  IF NOT (((NEW.`month` >= 1) AND (NEW.`month` <= 12))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetLifeMonth_month_check'; END IF;
END;
CREATE TRIGGER `PetStoryEvent_validate_insert` BEFORE INSERT ON `PetStoryEvent` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`revision` > 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetStoryEvent_revision_check'; END IF;
  IF NOT ((NEW.`status` IN ('open', 'responding', 'resolved', 'closed'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetStoryEvent_status_check'; END IF;
END;
CREATE TRIGGER `PetStoryEvent_validate_update` BEFORE UPDATE ON `PetStoryEvent` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`revision` > 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetStoryEvent_revision_check'; END IF;
  IF NOT ((NEW.`status` IN ('open', 'responding', 'resolved', 'closed'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetStoryEvent_status_check'; END IF;
END;
CREATE TRIGGER `PetStoryDraftJob_validate_insert` BEFORE INSERT ON `PetStoryDraftJob` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`status` IN ('queued', 'working', 'completed', 'obsolete', 'failed'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetStoryDraftJob_status_check'; END IF;
END;
CREATE TRIGGER `PetStoryDraftJob_validate_update` BEFORE UPDATE ON `PetStoryDraftJob` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`status` IN ('queued', 'working', 'completed', 'obsolete', 'failed'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetStoryDraftJob_status_check'; END IF;
END;
CREATE TRIGGER `PetArtJob_validate_insert` BEFORE INSERT ON `PetArtJob` FOR EACH ROW
BEGIN
  IF NOT (((NEW.`month` >= 1) AND (NEW.`month` <= 12))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetArtJob_month_check'; END IF;
  IF NOT (((NEW.`status`) IN ('queued', 'generating', 'failed', 'ready', 'obsolete'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetArtJob_status_check'; END IF;
END;
CREATE TRIGGER `PetArtJob_validate_update` BEFORE UPDATE ON `PetArtJob` FOR EACH ROW
BEGIN
  IF NOT (((NEW.`month` >= 1) AND (NEW.`month` <= 12))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetArtJob_month_check'; END IF;
  IF NOT (((NEW.`status`) IN ('queued', 'generating', 'failed', 'ready', 'obsolete'))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetArtJob_status_check'; END IF;
END;
CREATE TRIGGER `PetArtEdition_validate_insert` BEFORE INSERT ON `PetArtEdition` FOR EACH ROW
BEGIN
  IF NOT (((NEW.`month` >= 1) AND (NEW.`month` <= 12))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetArtEdition_month_check'; END IF;
END;
CREATE TRIGGER `PetArtEdition_validate_update` BEFORE UPDATE ON `PetArtEdition` FOR EACH ROW
BEGIN
  IF NOT (((NEW.`month` >= 1) AND (NEW.`month` <= 12))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetArtEdition_month_check'; END IF;
END;
CREATE TRIGGER `PetArtCall_validate_insert` BEFORE INSERT ON `PetArtCall` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`reservedFen` >= 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetArtCall_reservedFen_check'; END IF;
  IF NOT ((((NEW.`actualFen` IS NULL) = (NEW.`reconciledAt` IS NULL)) AND ((NEW.`actualFen` IS NULL) OR ((NEW.`actualFen` >= 0) AND (((NEW.`status`) = 'returned') OR (((NEW.`status`) = 'rejected') AND (NEW.`actualFen` = 0)) OR (((NEW.`status`) = 'paid_lost') AND (NEW.`actualFen` > 0))))))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetArtCall_receipt'; END IF;
END;
CREATE TRIGGER `PetArtCall_validate_update` BEFORE UPDATE ON `PetArtCall` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`reservedFen` >= 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetArtCall_reservedFen_check'; END IF;
  IF NOT ((((NEW.`actualFen` IS NULL) = (NEW.`reconciledAt` IS NULL)) AND ((NEW.`actualFen` IS NULL) OR ((NEW.`actualFen` >= 0) AND (((NEW.`status`) = 'returned') OR (((NEW.`status`) = 'rejected') AND (NEW.`actualFen` = 0)) OR (((NEW.`status`) = 'paid_lost') AND (NEW.`actualFen` > 0))))))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetArtCall_receipt'; END IF;
END;
CREATE TRIGGER `PetStoryEvidence_validate_insert` BEFORE INSERT ON `PetStoryEvidence` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`revision` > 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetStoryEvidence_revision_check'; END IF;
END;
CREATE TRIGGER `PetStoryEvidence_validate_update` BEFORE UPDATE ON `PetStoryEvidence` FOR EACH ROW
BEGIN
  IF NOT ((NEW.`revision` > 0)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetStoryEvidence_revision_check'; END IF;
END;
CREATE TRIGGER `PetTemperamentSnapshot_validate_insert` BEFORE INSERT ON `PetTemperamentSnapshot` FOR EACH ROW
BEGIN
  IF NOT (((NEW.`curiosity` >= (0)) AND (NEW.`curiosity` <= (1)))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetTemperamentSnapshot_curiosity_check'; END IF;
  IF NOT (((NEW.`sociability` >= (0)) AND (NEW.`sociability` <= (1)))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetTemperamentSnapshot_sociability_check'; END IF;
  IF NOT (((NEW.`sensitivity` >= (0)) AND (NEW.`sensitivity` <= (1)))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetTemperamentSnapshot_sensitivity_check'; END IF;
END;
CREATE TRIGGER `PetTemperamentSnapshot_validate_update` BEFORE UPDATE ON `PetTemperamentSnapshot` FOR EACH ROW
BEGIN
  IF NOT (((NEW.`curiosity` >= (0)) AND (NEW.`curiosity` <= (1)))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetTemperamentSnapshot_curiosity_check'; END IF;
  IF NOT (((NEW.`sociability` >= (0)) AND (NEW.`sociability` <= (1)))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetTemperamentSnapshot_sociability_check'; END IF;
  IF NOT (((NEW.`sensitivity` >= (0)) AND (NEW.`sensitivity` <= (1)))) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='PetTemperamentSnapshot_sensitivity_check'; END IF;
END;

CREATE TRIGGER ChatTurn_withdraw_evidence AFTER UPDATE ON ChatTurn FOR EACH ROW
BEGIN
  DECLARE affected JSON;
  DECLARE memories JSON;
  IF (NEW.hidden AND NOT OLD.hidden) OR (NEW.memorySuppressed AND NOT OLD.memorySuppressed) THEN
    WITH RECURSIVE events(id) AS (
      SELECT eventId FROM PetStoryTurnEvidence WHERE turnId=NEW.id
      UNION DISTINCT SELECT id FROM PetStoryEvent WHERE petId=NEW.petId AND chatEvidenceBefore>=NEW.createdAt AND OLD.status='completed'
      UNION DISTINCT SELECT s.eventId FROM events e JOIN MemoryEntry m ON m.sourceEventId=e.id AND m.revision=1
        JOIN PetStoryEvidence s ON s.memoryId=m.id AND s.revision=m.revision
    ) SELECT JSON_ARRAYAGG(e.id) INTO affected FROM events e JOIN PetStoryEvent p ON e.id=p.id WHERE NOT p.chatEvidenceWithdrawn;
    IF affected IS NOT NULL THEN
      SELECT JSON_ARRAYAGG(id) INTO memories FROM MemoryEntry WHERE sourceEventId MEMBER OF(affected) AND revision=1 AND status='active';
      UPDATE AccountMemoryState SET memoryRevision=memoryRevision+1 WHERE accountId IN (SELECT accountId FROM PetStoryEvent WHERE id MEMBER OF(affected));
      UPDATE PetStoryEvent SET chatEvidenceWithdrawn=true,revision=revision+1,status=IF(status IN ('open','responding'),'closed',status),leaseToken=NULL,leaseUntil=NULL WHERE id MEMBER OF(affected);
      UPDATE MemoryEntry SET status='deleted',text='',sourceTurnId=NULL,revision=revision+1,updatedAt=UTC_TIMESTAMP(3) WHERE id MEMBER OF(memories);
      UPDATE ProfileChangeProposal SET status='cancelled' WHERE status='pending' AND evidenceMemoryId MEMBER OF(memories);
      UPDATE MemoryRelation SET status='retracted',validTo=UTC_TIMESTAMP(3),revision=revision+1 WHERE status='confirmed' AND evidenceMemoryId MEMBER OF(memories);
    END IF;
  END IF;
END;
