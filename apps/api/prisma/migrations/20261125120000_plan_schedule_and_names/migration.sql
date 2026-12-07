-- CreateEnum
CREATE TYPE "ScheduleMode" AS ENUM ('FIXED', 'ROTATION');

-- AlterTable
ALTER TABLE "Plan" ADD COLUMN "scheduleMode" "ScheduleMode" NOT NULL DEFAULT 'FIXED',
ADD COLUMN "weekStartsOn" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "SessionExercise" ADD COLUMN "customName" TEXT;
