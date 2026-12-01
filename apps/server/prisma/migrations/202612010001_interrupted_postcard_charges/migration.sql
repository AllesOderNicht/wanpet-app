-- A claim could cancel a postcard before the lifetime worker classified its outstanding charge.
UPDATE "ImageCharge" AS charge
SET status = 'uncertain'
FROM "ImageJob" AS job
WHERE job.id = charge."jobId"
  AND job.attempt = charge.attempt
  AND job.origin = 'postcard'
  AND job.status = 'cancelled'
  AND job.error = 'TRIP_INTERRUPTED'
  AND charge.status = 'reserved';
