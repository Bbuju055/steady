-- The parse-plan Edge Function reads only imports the API has already allowed. The API
-- checks Pro (or the free first import) and the daily limit while it creates the import;
-- the function then claims that import here and parses the text stored on it. A signed-in
-- account can't call the function for extra AI reads, and each import is read a bounded
-- number of times (a retry after a cut-off read counts as another attempt).

ALTER TABLE "ImportJob" ADD COLUMN "parseAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ImportJob" ADD COLUMN "parseClaimedAt" TIMESTAMP(3);

-- Returns the import's text when the caller owns it, it is still being read, it has
-- attempts left and no read is running; otherwise NULL.
CREATE OR REPLACE FUNCTION public.claim_import_parse(p_import_id TEXT, p_auth_id UUID, p_max_attempts INT, p_stale_seconds INT)
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE "ImportJob" j
  SET "parseAttempts" = j."parseAttempts" + 1, "parseClaimedAt" = now()
  FROM "User" u
  WHERE j."id" = p_import_id
    AND j."userId" = u."id"
    AND u."authId" = p_auth_id::text
    AND j."status" = 'PARSING'
    AND j."parseAttempts" < p_max_attempts
    AND (j."parseClaimedAt" IS NULL OR j."parseClaimedAt" < now() - make_interval(secs => p_stale_seconds))
  RETURNING j."sourceText";
$$;

-- Lets a read that failed on our side (no result) be tried again straight away.
CREATE OR REPLACE FUNCTION public.release_import_parse(p_import_id TEXT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE "ImportJob" SET "parseClaimedAt" = NULL WHERE "id" = p_import_id;
$$;

REVOKE ALL ON FUNCTION public.claim_import_parse(TEXT, UUID, INT, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_import_parse(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_import_parse(TEXT, UUID, INT, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_import_parse(TEXT) TO service_role;
