-- Left by a change of week start, so the program week never goes back. Nullable; existing plans unchanged.
ALTER TABLE "Plan" ADD COLUMN "weekAnchor" JSONB;
