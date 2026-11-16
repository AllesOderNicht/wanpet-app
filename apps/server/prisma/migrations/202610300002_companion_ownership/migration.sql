-- Forward-only ownership backfill. Existing identities, trips, inventory and ledgers remain intact.
UPDATE "Player" p SET "activePetId"=(SELECT min(c.id::text)::uuid FROM "Pet" c WHERE c."playerId"=p.id)
WHERE p."activePetId" IS NULL AND (SELECT count(*) FROM "Pet" c WHERE c."playerId"=p.id)=1;
UPDATE "Trip" t SET "petId"=p."activePetId" FROM "Player" p WHERE p.id=t."playerId" AND t."petId" IS NULL;
-- Legacy memories remain available for review, without upgrading unverified extraction into authoritative facts.
INSERT INTO "MemoryEntry" (id,"accountId","petId",scope,"scopeOwnerKey",kind,"canonicalKey",text,"sourceTurnId",status,revision,"updatedAt")
SELECT m.id,p."accountId",m."petId",'pet','pet:' || m."petId"::text,'fact','legacy.' || replace(m.id::text,'-',''),left(m.text,1000),m."sourceTurnId",'legacy_unverified',1,m."updatedAt"
FROM "LongMemory" m JOIN "Pet" c ON c.id=m."petId" JOIN "Player" p ON p.id=c."playerId" WHERE m.active AND length(trim(m.text))>0
ON CONFLICT (id) DO NOTHING;
-- Retire only the old automatic extraction queue; preserve the chat records themselves.
DELETE FROM "MemoryTask";
UPDATE "ChatTurn" SET "memoryStatus"='ready' WHERE "memoryStatus"='pending';
