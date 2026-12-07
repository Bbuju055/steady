-- Lock-screen rest countdowns waiting for their 0:00 end push, so a redeploy mid-rest still
-- ends them. Only the API (service connection) reads or writes this table.
CREATE TABLE "RestActivityEnd" (
    "authId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "fireAt" TIMESTAMP(3) NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RestActivityEnd_pkey" PRIMARY KEY ("authId")
);

CREATE INDEX "RestActivityEnd_fireAt_idx" ON "RestActivityEnd"("fireAt");

ALTER TABLE "RestActivityEnd" ENABLE ROW LEVEL SECURITY;
