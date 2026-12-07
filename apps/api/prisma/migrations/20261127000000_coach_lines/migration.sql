-- "Steady reads your week": every line shown on Today, so a line is phrased once per signal per day,
-- the next line can build on earlier ones (memory), and the weekly letter can look back at them.
-- Rows also count toward the read-week Edge Function's daily quota. Only the service role (inside
-- the function) touches this table, through the functions below; it is closed to the Data API.

CREATE TABLE "CoachLine" (
    "id" BIGSERIAL NOT NULL,
    "authId" UUID NOT NULL,
    "day" DATE NOT NULL,
    "moment" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "factsKey" TEXT NOT NULL,
    "facts" JSONB NOT NULL,
    "text" TEXT,
    "source" TEXT,
    "feedback" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoachLine_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CoachLine_authId_day_moment_kind_factsKey_key" ON "CoachLine"("authId", "day", "moment", "kind", "factsKey");
CREATE INDEX "CoachLine_authId_createdAt_idx" ON "CoachLine"("authId", "createdAt");
CREATE INDEX "CoachLine_createdAt_idx" ON "CoachLine"("createdAt");

ALTER TABLE "CoachLine" ENABLE ROW LEVEL SECURITY;

-- The line already written for this signal today ({"id", "text"}), or a new empty row to fill
-- ({"id", "claimed": true}), or NULL when the person (or everyone) is over the 24-hour limit.
CREATE OR REPLACE FUNCTION public.claim_coach_line(
  p_auth_id UUID, p_day DATE, p_moment TEXT, p_kind TEXT, p_facts_key TEXT, p_facts JSONB,
  p_user_limit INT, p_global_limit INT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  found "CoachLine"%ROWTYPE;
  new_id BIGINT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('line:' || p_auth_id::text));
  SELECT * INTO found FROM "CoachLine"
    WHERE "authId" = p_auth_id AND "day" = p_day AND "moment" = p_moment AND "kind" = p_kind AND "factsKey" = p_facts_key;
  IF FOUND THEN
    RETURN jsonb_build_object('id', found."id", 'text', found."text");
  END IF;
  IF (SELECT count(*) FROM "CoachLine" WHERE "authId" = p_auth_id AND "createdAt" > now() - interval '24 hours') >= p_user_limit THEN
    RETURN NULL;
  END IF;
  IF (SELECT count(*) FROM "CoachLine" WHERE "createdAt" > now() - interval '24 hours') >= p_global_limit THEN
    RETURN NULL;
  END IF;
  INSERT INTO "CoachLine" ("authId", "day", "moment", "kind", "factsKey", "facts")
    VALUES (p_auth_id, p_day, p_moment, p_kind, p_facts_key, p_facts) RETURNING "id" INTO new_id;
  RETURN jsonb_build_object('id', new_id, 'claimed', true);
END;
$$;

-- Saves the line the person saw: the model's, or the app's template when the model's line failed
-- the voice check (source says which).
CREATE OR REPLACE FUNCTION public.fill_coach_line(p_id BIGINT, p_text TEXT, p_source TEXT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE "CoachLine" SET "text" = p_text, "source" = p_source WHERE "id" = p_id;
$$;

-- Gives the row back when the call failed on our side, so it neither counts nor blocks a retry.
CREATE OR REPLACE FUNCTION public.release_coach_line(p_id BIGINT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  DELETE FROM "CoachLine" WHERE "id" = p_id AND "text" IS NULL;
$$;

-- The person's latest lines, newest first, for the model to build on.
CREATE OR REPLACE FUNCTION public.recent_coach_lines(p_auth_id UUID, p_limit INT)
RETURNS TABLE ("day" DATE, "kind" TEXT, "text" TEXT)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT "day", "kind", "text" FROM "CoachLine"
  WHERE "authId" = p_auth_id AND "text" IS NOT NULL
  ORDER BY "createdAt" DESC
  LIMIT LEAST(p_limit, 20);
$$;

-- "Not useful": the person's own mark on one of their lines.
CREATE OR REPLACE FUNCTION public.mark_coach_line(p_id BIGINT, p_auth_id UUID, p_feedback TEXT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE "CoachLine" SET "feedback" = p_feedback WHERE "id" = p_id AND "authId" = p_auth_id RETURNING true;
$$;

REVOKE ALL ON FUNCTION public.claim_coach_line(UUID, DATE, TEXT, TEXT, TEXT, JSONB, INT, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fill_coach_line(BIGINT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_coach_line(BIGINT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.recent_coach_lines(UUID, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_coach_line(BIGINT, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_coach_line(UUID, DATE, TEXT, TEXT, TEXT, JSONB, INT, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.fill_coach_line(BIGINT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_coach_line(BIGINT) TO service_role;
GRANT EXECUTE ON FUNCTION public.recent_coach_lines(UUID, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_coach_line(BIGINT, UUID, TEXT) TO service_role;
