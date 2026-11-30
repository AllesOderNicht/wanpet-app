ALTER TABLE "PetArtCall"
  ADD COLUMN "actualFen" INTEGER,
  ADD COLUMN "reconciledAt" TIMESTAMPTZ(3);

-- The previous reconciliation path replaced the reservation with the confirmed bill.
-- An ordinary provider rejection retained its positive unit reservation.
UPDATE "PetArtCall" SET "actualFen" = "reservedFen", "reconciledAt" = "finishedAt"
WHERE ("status" = 'paid_lost' OR ("status" = 'rejected' AND "reservedFen" = 0))
  AND "finishedAt" IS NOT NULL;

ALTER TABLE "PetArtCall" ADD CONSTRAINT "PetArtCall_receipt"
  CHECK (("actualFen" IS NULL) = ("reconciledAt" IS NULL)
    AND ("actualFen" IS NULL OR ("actualFen" >= 0 AND
      ("status" = 'returned' OR ("status" = 'rejected' AND "actualFen" = 0)
        OR ("status" = 'paid_lost' AND "actualFen" > 0)))));
