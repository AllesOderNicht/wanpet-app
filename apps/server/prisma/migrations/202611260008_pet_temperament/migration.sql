CREATE TABLE "PetTemperamentSnapshot" (
  "id" BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  "petId" UUID NOT NULL REFERENCES "Pet"(id),
  "effectiveAt" TIMESTAMPTZ(3) NOT NULL,
  "curiosity" DOUBLE PRECISION NOT NULL CHECK ("curiosity" BETWEEN 0 AND 1),
  "sociability" DOUBLE PRECISION NOT NULL CHECK ("sociability" BETWEEN 0 AND 1),
  "sensitivity" DOUBLE PRECISION NOT NULL CHECK ("sensitivity" BETWEEN 0 AND 1)
);
CREATE INDEX "PetTemperamentSnapshot_petId_effectiveAt_id_idx"
  ON "PetTemperamentSnapshot" ("petId", "effectiveAt", "id");

-- Import only observations with a documented date. The pet's birth date is not evidence of a trait.
WITH observations AS (
  SELECT "petId", "startedAt" AS at, "profile"->'temperament' AS traits, 0 AS priority FROM "PetLifeMonth"
  UNION ALL
  SELECT "petId", "updatedAt", temperament, 1 FROM "PetProfile"
)
INSERT INTO "PetTemperamentSnapshot" ("petId","effectiveAt","curiosity","sociability","sensitivity")
SELECT "petId", at, (traits->>'curiosity')::float8, (traits->>'sociability')::float8, (traits->>'sensitivity')::float8
FROM observations
WHERE jsonb_typeof(traits->'curiosity') = 'number' AND (traits->'curiosity') BETWEEN '0'::jsonb AND '1'::jsonb
  AND jsonb_typeof(traits->'sociability') = 'number' AND (traits->'sociability') BETWEEN '0'::jsonb AND '1'::jsonb
  AND jsonb_typeof(traits->'sensitivity') = 'number' AND (traits->'sensitivity') BETWEEN '0'::jsonb AND '1'::jsonb
ORDER BY "petId", at, priority;
