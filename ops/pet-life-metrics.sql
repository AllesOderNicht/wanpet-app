-- All durations are reported in seconds. p95 uses nearest rank.
START TRANSACTION READ ONLY;
SELECT COUNT(*) AS decisions,
       SUM(JSON_CONTAINS(JSON_EXTRACT(context,'$.candidates'),JSON_QUOTE('c_event'))) AS offered_event,
       SUM(result->>'$.kind'='event' AND status='applied') AS selected_event,
       (SELECT COUNT(*) FROM PetStoryEvent WHERE createdAt >= UTC_TIMESTAMP() - INTERVAL 24 HOUR) AS cards_created
  FROM BehaviorRun WHERE startedAt >= UTC_TIMESTAMP() - INTERVAL 24 HOUR;
SELECT status, COUNT(*) AS cards,
       MAX(IF(status='open' AND expiresAt < UTC_TIMESTAMP(),TIMESTAMPDIFF(SECOND,expiresAt,UTC_TIMESTAMP()),NULL)) AS expiry_lag,
       MAX(IF(status='responding',TIMESTAMPDIFF(SECOND,acceptedAt,UTC_TIMESTAMP()),NULL)) AS oldest_pending_response
  FROM PetStoryEvent GROUP BY status;
WITH resolved AS (
  SELECT id, acceptedAt, CAST(REPLACE(LEFT(outcome->>'$.at',23),'T',' ') AS DATETIME(3)) AS resolvedAt
  FROM PetStoryEvent WHERE status='resolved'
), recent AS (SELECT * FROM resolved WHERE resolvedAt >= UTC_TIMESTAMP() - INTERVAL 24 HOUR),
latencies AS (
  SELECT TIMESTAMPDIFF(MICROSECOND,acceptedAt,resolvedAt)/1000000 AS seconds,
         CUME_DIST() OVER (ORDER BY TIMESTAMPDIFF(MICROSECOND,acceptedAt,resolvedAt)) AS fraction
  FROM recent WHERE acceptedAt IS NOT NULL
)
SELECT (SELECT COUNT(*) FROM recent) AS resolved_cards,
       (SELECT COUNT(*) FROM MemoryEntry JOIN recent ON sourceEventId=recent.id WHERE status='active') AS retained_memories,
       (SELECT MIN(seconds) FROM latencies WHERE fraction >= 0.95) AS p95_free_response_time;
SELECT status,error,COUNT(*) AS jobs,
       MAX(IF(status='queued' AND notBefore < UTC_TIMESTAMP(),TIMESTAMPDIFF(SECOND,notBefore,UTC_TIMESTAMP()),NULL)) AS queue_lag
  FROM PetArtJob GROUP BY status,error;
WITH calls AS (
  SELECT c.*,j.petId FROM PetArtCall c JOIN PetArtJob j ON j.id=c.jobId
  WHERE c.createdAt >= UTC_TIMESTAMP() - INTERVAL 7 DAY
), returned AS (
  SELECT id,TIMESTAMPDIFF(MICROSECOND,createdAt,finishedAt)/1000000 AS seconds,
         CUME_DIST() OVER (PARTITION BY day,petId,step ORDER BY TIMESTAMPDIFF(MICROSECOND,createdAt,finishedAt)) AS fraction
  FROM calls WHERE status='returned' AND finishedAt IS NOT NULL
)
SELECT c.day,c.petId,c.step,c.status,COUNT(*) AS calls,SUM(actualFen) AS confirmed_fen,
       SUM(IF(actualFen IS NULL AND status<>'rejected',reservedFen,0)) AS outstanding_reserve_fen,
       SUM(actualFen IS NULL AND status<>'rejected') AS unconfirmed_calls,
       MIN(IF(r.fraction>=0.95,r.seconds,NULL)) AS p95_return_time
  FROM calls c LEFT JOIN returned r ON r.id=c.id GROUP BY c.day,c.petId,c.step,c.status;
SELECT c.day,c.id AS request_id,j.petId,c.step,c.status,c.reservedFen
  FROM PetArtCall c JOIN PetArtJob j ON j.id=c.jobId WHERE c.actualFen IS NULL AND
  (c.status IN ('returned','unknown') OR (c.status='submitted' AND (j.error='ART_UPSTREAM_UNKNOWN' OR EXISTS
   (SELECT 1 FROM GenerationJob g WHERE g.id=c.id AND g.error='ART_UPSTREAM_UNKNOWN'))))
  ORDER BY c.createdAt,c.id LIMIT 100;
SELECT COUNT(*) AS living,SUM(nextAt<UTC_TIMESTAMP()) AS clocks_due,
       MAX(IF(nextAt<UTC_TIMESTAMP(),TIMESTAMPDIFF(SECOND,nextAt,UTC_TIMESTAMP()),NULL)) AS clock_lag
  FROM PetLifetime WHERE diedAt IS NULL;
SELECT deathReason,COUNT(*) FROM PetLifetime WHERE diedAt IS NOT NULL GROUP BY deathReason;
COMMIT;
