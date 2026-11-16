ALTER TABLE "PetState"
  ADD COLUMN "nextDecisionAt" TIMESTAMPTZ(3) NOT NULL DEFAULT (now() + interval '20 minutes'),
  ADD COLUMN "scheduleToken" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "scheduleLeaseUntil" TIMESTAMPTZ(3);
CREATE INDEX "PetState_enabled_nextDecisionAt_idx" ON "PetState"("enabled", "nextDecisionAt");
-- Retain historical plans and runs, but the adaptive scheduler owns future dispatch.
UPDATE "BehaviorScheduleSlot" SET status = 'expired' WHERE status IN ('pending', 'leased');
