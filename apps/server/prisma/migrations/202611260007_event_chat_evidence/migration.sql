BEGIN;
ALTER TABLE "PetStoryEvent" ADD COLUMN "chatEvidenceWithdrawn" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "chatEvidenceBefore" TIMESTAMPTZ(3);
CREATE INDEX "PetStoryEvent_petId_chatEvidenceBefore_idx" ON "PetStoryEvent"("petId","chatEvidenceBefore");
CREATE TABLE "PetStoryTurnEvidence" (
  "eventId" UUID NOT NULL REFERENCES "PetStoryEvent"(id),
  "turnId" UUID NOT NULL REFERENCES "ChatTurn"(id),
  PRIMARY KEY ("eventId","turnId")
);
CREATE INDEX "PetStoryTurnEvidence_turnId_idx" ON "PetStoryTurnEvidence"("turnId");

-- A completed follow-up did not persist targetId on its job. Its target is
-- recoverable when exactly one card was shown. Ambiguous editions are marked
-- below with a cutoff, without binding all of this pet's historical conversations.
CREATE TEMP TABLE story_authors ON COMMIT DROP AS
SELECT e.id AS event_id, e."petId", r.context, r."startedAt" AS read_at, e."createdAt" AS published_at
FROM "PetStoryEvent" e JOIN "BehaviorRun" r ON r.id=e."originRunId";
CREATE TEMP TABLE story_followups ON COMMIT DROP AS
SELECT r.id, r."petId", r."startedAt", r.context, j."updatedAt" AS published_at,
  CASE WHEN jsonb_typeof(r.context->'ongoingEvents')='array' THEN r.context->'ongoingEvents' ELSE '[]'::jsonb END AS shown
FROM "PetStoryDraftJob" j JOIN "BehaviorRun" r ON r.id=j."runId"
WHERE j.status='completed' AND NOT EXISTS (SELECT 1 FROM "PetStoryEvent" e WHERE e."originRunId"=r.id);
INSERT INTO story_authors
SELECT e.id,e."petId",r.context,r."startedAt",r.published_at FROM story_followups r JOIN "PetStoryEvent" e
  ON e."petId"=r."petId" AND r.shown->0->>'id'=e.id::text
WHERE jsonb_array_length(r.shown)=1 AND e.draft->>'targetId'=e.id::text;

CREATE TEMP TABLE story_inputs ON COMMIT DROP AS
SELECT DISTINCT a.event_id, t.id AS turn_id, a.published_at FROM story_authors a
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(a.context->'history')='array' THEN a.context->'history' ELSE '[]'::jsonb END) h
JOIN "ChatTurn" t ON t.id=(h->>'id')::uuid AND t."petId"=a."petId";
CREATE TEMP TABLE story_edges ON COMMIT DROP AS
SELECT DISTINCT e.id AS parent_id,a.event_id AS child_id,a.read_at,a.published_at FROM story_authors a
CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(a.context->'ongoingEvents')='array' THEN a.context->'ongoingEvents' ELSE '[]'::jsonb END) c
JOIN "PetStoryEvent" e ON e.id=(c->>'id')::uuid AND e."petId"=a."petId" AND e.id<>a.event_id;
INSERT INTO story_edges
SELECT m."sourceEventId",a.event_id,a.read_at,a.published_at FROM story_authors a
JOIN "PetStoryEvidence" l ON l."eventId"=a.event_id JOIN "MemoryEntry" m ON m.id=l."memoryId"
WHERE m."sourceEventId" IS NOT NULL AND m.revision=1 AND l.revision=1
AND a.context->'memories' @> jsonb_build_array(jsonb_build_object('id',m.id,'revision',1));
CREATE INDEX ON story_edges(parent_id);
WITH RECURSIVE supplied(event_id,turn_id,published_at) AS (
  SELECT event_id,turn_id,published_at FROM story_inputs UNION
  SELECT e.child_id,s.turn_id,e.published_at FROM supplied s JOIN story_edges e ON e.parent_id=s.event_id AND s.published_at<=e.read_at
)
INSERT INTO "PetStoryTurnEvidence"("eventId","turnId") SELECT DISTINCT event_id,turn_id FROM supplied;

-- A separately authored owner correction is a new fact. An active event memory
-- at revision 1 is the event writer's original text; later active revisions are
-- explicit corrections. Other memories on the same subject have different IDs.
CREATE FUNCTION wanpet_retract_story_evidence(source_events UUID[]) RETURNS void LANGUAGE sql AS $$
  WITH RECURSIVE affected(id) AS (
    SELECT unnest(source_events)
    UNION
    SELECT link."eventId" FROM affected a JOIN "MemoryEntry" m ON m."sourceEventId"=a.id AND m.revision=1
      JOIN "PetStoryEvidence" link ON link."memoryId"=m.id AND link.revision=m.revision
  ), flagged AS (
    UPDATE "PetStoryEvent" e SET "chatEvidenceWithdrawn"=true, revision=e.revision+1,
      status=CASE WHEN e.status IN ('open','responding') THEN 'closed' ELSE e.status END,
      "leaseToken"=NULL,"leaseUntil"=NULL
    FROM affected a WHERE e.id=a.id AND NOT e."chatEvidenceWithdrawn" RETURNING e.id,e."accountId"
  ), erased AS (
    UPDATE "MemoryEntry" m SET status='deleted',text='',"sourceTurnId"=NULL,revision=m.revision+1,"updatedAt"=clock_timestamp()
    FROM flagged f WHERE m."sourceEventId"=f.id AND m.status='active' AND m.revision=1 RETURNING m.id
  ), cancelled AS (
    UPDATE "ProfileChangeProposal" SET status='cancelled' WHERE status='pending' AND "evidenceMemoryId" IN (SELECT id FROM erased)
  ), retracted AS (
    UPDATE "MemoryRelation" SET status='retracted',"validTo"=clock_timestamp(),revision=revision+1
      WHERE status='confirmed' AND "evidenceMemoryId" IN (SELECT id FROM erased)
  )
  UPDATE "AccountMemoryState" SET "memoryRevision"="memoryRevision"+1 WHERE "accountId" IN (SELECT "accountId" FROM flagged)
$$;
CREATE FUNCTION wanpet_story_turn_changed() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF TG_RELID <> 'public."ChatTurn"'::regclass THEN RAISE EXCEPTION 'Unexpected trigger source'; END IF;
  PERFORM public.wanpet_retract_story_evidence(ARRAY(
    SELECT "eventId" FROM "PetStoryTurnEvidence" WHERE "turnId"=NEW.id
    UNION SELECT id FROM "PetStoryEvent" WHERE "petId"=NEW."petId" AND "chatEvidenceBefore">=NEW."createdAt"
      AND OLD.status='completed' AND NOT "chatEvidenceWithdrawn"
  ));
  RETURN NULL;
END
$$;
CREATE TRIGGER wanpet_story_turn_withdrawn AFTER UPDATE OF hidden,"memorySuppressed" ON "ChatTurn"
FOR EACH ROW WHEN ((NEW.hidden AND NOT OLD.hidden) OR (NEW."memorySuppressed" AND NOT OLD."memorySuppressed"))
EXECUTE FUNCTION wanpet_story_turn_changed();

-- Trace pruning removes both wording and turn IDs. With no possible prior chat,
-- missing history is harmless. Keep the archived play record and existing memories.
-- Store a time bound on an untraceable edition, to use only on an actual deletion.
WITH RECURSIVE unknown_roots(id,published_at,cutoff) AS (
  SELECT e.id,a.published_at,a.read_at FROM story_authors a JOIN "PetStoryEvent" e ON e.id=a.event_id
  WHERE jsonb_typeof(a.context->'history') IS DISTINCT FROM 'array'
    AND EXISTS (SELECT 1 FROM "ChatTurn" t WHERE t."petId"=e."petId" AND t."createdAt"<=a.read_at)
  UNION
  SELECT e.id,f.published_at,f."startedAt" FROM "PetStoryEvent" e JOIN story_followups f ON f."petId"=e."petId" AND f."startedAt" BETWEEN e."createdAt" AND e."expiresAt"
  WHERE e.draft->>'targetId'=e.id::text AND (f.context IS NULL OR (jsonb_array_length(f.shown)>1 AND f.shown @> jsonb_build_array(jsonb_build_object('id',e.id))))
  UNION
  SELECT e.id,e."createdAt",LEAST(e."expiresAt",CURRENT_TIMESTAMP) FROM "PetStoryEvent" e WHERE e.draft->>'targetId'=e.id::text AND NOT EXISTS (
    SELECT 1 FROM story_followups f WHERE f."petId"=e."petId" AND f."startedAt" BETWEEN e."createdAt" AND e."expiresAt"
    AND (f.context IS NULL OR f.shown @> jsonb_build_array(jsonb_build_object('id',e.id)))
  )
),
uncertain(id,published_at,cutoff) AS (
  SELECT id,published_at,cutoff FROM unknown_roots UNION
  SELECT e.child_id,e.published_at,r.cutoff FROM uncertain r JOIN story_edges e ON e.parent_id=r.id AND r.published_at<=e.read_at
)
UPDATE "PetStoryEvent" e SET "chatEvidenceBefore"=s.cutoff
FROM (SELECT id,MAX(cutoff) AS cutoff FROM uncertain GROUP BY id) s WHERE s.id=e.id;
SELECT wanpet_retract_story_evidence(ARRAY(
  SELECT l."eventId" FROM "PetStoryTurnEvidence" l JOIN "ChatTurn" t ON t.id=l."turnId" WHERE t.hidden OR t."memorySuppressed"
  UNION SELECT e.id FROM "PetStoryEvent" e WHERE e."chatEvidenceBefore" IS NOT NULL AND EXISTS (
    SELECT 1 FROM "ChatTurn" t WHERE t."petId"=e."petId" AND t."createdAt"<=e."chatEvidenceBefore" AND (t.hidden OR t."memorySuppressed")
  )
));
REVOKE EXECUTE ON FUNCTION wanpet_retract_story_evidence(UUID[]) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION wanpet_story_turn_changed() FROM PUBLIC;
COMMIT;
