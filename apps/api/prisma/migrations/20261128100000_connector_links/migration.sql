-- Connected outside apps (the Claude connector). Only the API (service connection) reads or
-- writes this table; it is closed to the Data API.
CREATE TABLE "ConnectorLink" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "client" TEXT NOT NULL,
    "oauthClientId" TEXT,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "disconnectedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConnectorLink_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ConnectorLink_userId_client_key" ON "ConnectorLink"("userId", "client");

ALTER TABLE "ConnectorLink" ADD CONSTRAINT "ConnectorLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ConnectorLink" ENABLE ROW LEVEL SECURITY;
