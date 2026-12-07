-- Daily quota for the coach Edge Function, the same pattern as parse_quota: a signed-in
-- account can't run up the AI bill by messaging the coach in a loop. Only the service role
-- (used inside the function) can claim or release a slot; the table is closed to the Data API.

CREATE TABLE "CoachUsage" (
    "id" BIGSERIAL NOT NULL,
    "authId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoachUsage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CoachUsage_authId_createdAt_idx" ON "CoachUsage"("authId", "createdAt");
CREATE INDEX "CoachUsage_createdAt_idx" ON "CoachUsage"("createdAt");

ALTER TABLE "CoachUsage" ENABLE ROW LEVEL SECURITY;

-- Returns the new slot id, or NULL when the person (or everyone together) is over the
-- limit for the last 24 hours. A per-person advisory lock keeps parallel calls honest.
CREATE OR REPLACE FUNCTION public.claim_coach_slot(p_auth_id UUID, p_user_limit INT, p_global_limit INT)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  slot BIGINT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('coach:' || p_auth_id::text));
  IF (SELECT count(*) FROM "CoachUsage" WHERE "authId" = p_auth_id AND "createdAt" > now() - interval '24 hours') >= p_user_limit THEN
    RETURN NULL;
  END IF;
  IF (SELECT count(*) FROM "CoachUsage" WHERE "createdAt" > now() - interval '24 hours') >= p_global_limit THEN
    RETURN NULL;
  END IF;
  INSERT INTO "CoachUsage" ("authId") VALUES (p_auth_id) RETURNING "id" INTO slot;
  RETURN slot;
END;
$$;

-- Gives a slot back when the reply failed on our side, so a person isn't charged for it.
CREATE OR REPLACE FUNCTION public.release_coach_slot(p_slot_id BIGINT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  DELETE FROM "CoachUsage" WHERE "id" = p_slot_id;
$$;

REVOKE ALL ON FUNCTION public.claim_coach_slot(UUID, INT, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_coach_slot(BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_coach_slot(UUID, INT, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_coach_slot(BIGINT) TO service_role;
