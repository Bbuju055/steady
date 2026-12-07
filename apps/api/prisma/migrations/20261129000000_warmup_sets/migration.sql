-- Planned warm-up sets before an exercise's first working set.
ALTER TABLE "SessionExercise" ADD COLUMN "warmupSets" INTEGER NOT NULL DEFAULT 0;
