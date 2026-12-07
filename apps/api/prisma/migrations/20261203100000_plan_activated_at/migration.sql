-- When a plan became the active one, so days before it are never counted as missed.
-- Existing plans keep NULL (no limit); new plans get the time they are created.
ALTER TABLE "Plan" ADD COLUMN "activatedAt" TIMESTAMP(3);
ALTER TABLE "Plan" ALTER COLUMN "activatedAt" SET DEFAULT CURRENT_TIMESTAMP;
