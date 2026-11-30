-- Run read-only. The behavior trace retention is 48h, so use a 24h window.
BEGIN TRANSACTION READ ONLY;
SELECT count(*) AS decisions,
       count(*) FILTER (WHERE (context->'candidates') ? 'c_event') AS offered_event,
       count(*) FILTER (WHERE result->>'kind' = 'event' AND status = 'applied') AS selected_event,
       (SELECT count(*) FROM "PetStoryEvent" WHERE "createdAt" >= now() - interval '24 hours') AS cards_created
  FROM "BehaviorRun" WHERE "startedAt" >= now() - interval '24 hours';
SELECT status, count(*) AS cards,
       max(now() - "expiresAt") FILTER (WHERE status = 'open' AND "expiresAt" < now()) AS expiry_lag,
       max(now() - "acceptedAt") FILTER (WHERE status = 'responding') AS oldest_pending_response
  FROM "PetStoryEvent" GROUP BY status;
-- Resolved outcomes and eligible memories are committed in the same transaction.
-- Only count memories still retained after the owner's corrections or deletions.
SELECT count(*) AS resolved_cards, count(m.id) FILTER (WHERE m.status = 'active') AS retained_memories,
       percentile_cont(0.95) WITHIN GROUP (ORDER BY (e.outcome->>'at')::timestamptz - e."acceptedAt")
         FILTER (WHERE e."acceptedAt" IS NOT NULL) AS p95_free_response_time
  FROM "PetStoryEvent" e LEFT JOIN "MemoryEntry" m ON m."sourceEventId" = e.id
 WHERE e.status = 'resolved' AND (e.outcome->>'at')::timestamptz >= now() - interval '24 hours';
SELECT status, count(*) AS jobs FROM "PetArtJob" GROUP BY status;
SELECT status, error, count(*) AS jobs, max(now() - "notBefore")
         FILTER (WHERE status = 'queued' AND "notBefore" < now()) AS queue_lag
  FROM "PetArtJob" WHERE status IN ('queued', 'failed') GROUP BY status, error;
SELECT c.day, j."petId", c.step, c.status, count(*) AS calls,
       sum(c."actualFen") AS confirmed_fen,
       coalesce(sum(c."reservedFen") FILTER (WHERE c."actualFen" IS NULL AND c.status <> 'rejected'), 0) AS outstanding_reserve_fen,
       count(*) FILTER (WHERE c."actualFen" IS NULL AND c.status <> 'rejected') AS unconfirmed_calls,
       percentile_cont(0.95) WITHIN GROUP (ORDER BY c."finishedAt" - c."createdAt")
         FILTER (WHERE c.status = 'returned') AS p95_return_time
  FROM "PetArtCall" c JOIN "PetArtJob" j ON j.id = c."jobId"
 WHERE c."createdAt" >= now() - interval '7 days'
 GROUP BY c.day, j."petId", c.step, c.status ORDER BY c.day DESC, j."petId", c.step, c.status;
-- Oldest outstanding receipts, including calls from earlier billing periods.
SELECT c.day, c.id AS request_id, j."petId", c.step, c.status, c."reservedFen"
  FROM "PetArtCall" c JOIN "PetArtJob" j ON j.id = c."jobId"
 WHERE c."actualFen" IS NULL AND (c.status IN ('returned','unknown')
       OR (c.status = 'submitted' AND (j.error = 'ART_UPSTREAM_UNKNOWN' OR EXISTS (
              SELECT 1 FROM "GenerationJob" g WHERE g.id = c.id AND g.error = 'ART_UPSTREAM_UNKNOWN'))))
 ORDER BY c."createdAt", c.id LIMIT 100;
SELECT count(*) AS living, count(*) FILTER (WHERE "nextAt" < now()) AS clocks_due,
       max(now() - "nextAt") FILTER (WHERE "nextAt" < now()) AS clock_lag
  FROM "PetLifetime" WHERE "diedAt" IS NULL;
SELECT "deathReason",count(*) FROM "PetLifetime" WHERE "diedAt" IS NOT NULL GROUP BY "deathReason";
COMMIT;
