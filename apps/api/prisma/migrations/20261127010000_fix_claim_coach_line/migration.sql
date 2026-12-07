-- Fix: claim_coach_line named its row variable "found", which shadows PL/pgSQL's FOUND flag, so
-- "IF FOUND" read the row instead of the flag and every call failed. Same function, renamed variable.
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
  existing "CoachLine"%ROWTYPE;
  new_id BIGINT;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('line:' || p_auth_id::text));
  SELECT * INTO existing FROM "CoachLine"
    WHERE "authId" = p_auth_id AND "day" = p_day AND "moment" = p_moment AND "kind" = p_kind AND "factsKey" = p_facts_key;
  IF FOUND THEN
    RETURN jsonb_build_object('id', existing."id", 'text', existing."text");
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

REVOKE ALL ON FUNCTION public.claim_coach_line(UUID, DATE, TEXT, TEXT, TEXT, JSONB, INT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_coach_line(UUID, DATE, TEXT, TEXT, TEXT, JSONB, INT, INT) TO service_role;
