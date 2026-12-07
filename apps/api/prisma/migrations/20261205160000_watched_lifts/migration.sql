-- Lifts the person asked Steady to watch: exercise ids, at most three (checked by the API).
ALTER TABLE "User" ADD COLUMN "watchedLifts" TEXT[] DEFAULT ARRAY[]::TEXT[];
