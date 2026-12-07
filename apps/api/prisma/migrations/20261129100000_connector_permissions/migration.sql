-- Permission levels for connected apps, per-plan overrides, soft delete with restore,
-- and an activity list of direct changes so each one can be undone.
ALTER TABLE "ConnectorLink" ADD COLUMN "access" TEXT NOT NULL DEFAULT 'suggest';

ALTER TABLE "Plan" ADD COLUMN "claudeAccess" TEXT;
ALTER TABLE "Plan" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "Plan" ADD COLUMN "deletedBy" TEXT;

CREATE TABLE "ConnectorActivity" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "client" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DONE',
    "planId" TEXT NOT NULL,
    "planName" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "lines" JSONB,
    "edits" JSONB,
    "fromVersion" INTEGER,
    "toVersion" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "confirmedAt" TIMESTAMP(3),
    "undoneAt" TIMESTAMP(3),

    CONSTRAINT "ConnectorActivity_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ConnectorActivity_userId_createdAt_idx" ON "ConnectorActivity"("userId", "createdAt");

ALTER TABLE "ConnectorActivity" ADD CONSTRAINT "ConnectorActivity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Same as every other table: the app reaches data only through the API.
ALTER TABLE "ConnectorActivity" ENABLE ROW LEVEL SECURITY;
