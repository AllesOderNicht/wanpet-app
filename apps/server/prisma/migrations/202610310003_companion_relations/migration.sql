ALTER TABLE "MemoryRelation" ADD COLUMN "validFrom" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "MemoryRelation" ADD COLUMN "validTo" TIMESTAMPTZ(3);
UPDATE "MemoryRelation" SET "validTo"="validFrom" WHERE status='retracted';
ALTER TABLE "MemoryRelation" ADD CONSTRAINT "MemoryRelation_interval" CHECK ("validTo" IS NULL OR "validTo">="validFrom");
