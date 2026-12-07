-- The weekly letter. Letters live in "CoachLine" with moment 'week', kind 'weekly_letter' and day
-- set to the first day of the week they cover, so they share the claim, fill and quota functions.

-- Lines and letters in a date range, oldest first, so the letter can score the week's calls and
-- build on earlier letters.
CREATE OR REPLACE FUNCTION public.coach_lines_between(p_auth_id UUID, p_from DATE, p_to DATE)
RETURNS TABLE ("day" DATE, "moment" TEXT, "kind" TEXT, "facts" JSONB, "text" TEXT)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT "day", "moment", "kind", "facts", "text" FROM "CoachLine"
  WHERE "authId" = p_auth_id AND "text" IS NOT NULL AND "day" BETWEEN p_from AND p_to
  ORDER BY "day", "createdAt"
  LIMIT 200;
$$;

-- The daily line's memory leaves letters out: they're long and about a different moment.
CREATE OR REPLACE FUNCTION public.recent_coach_lines(p_auth_id UUID, p_limit INT)
RETURNS TABLE ("day" DATE, "kind" TEXT, "text" TEXT)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT "day", "kind", "text" FROM "CoachLine"
  WHERE "authId" = p_auth_id AND "text" IS NOT NULL AND "moment" <> 'week'
  ORDER BY "createdAt" DESC
  LIMIT LEAST(p_limit, 20);
$$;

REVOKE ALL ON FUNCTION public.coach_lines_between(UUID, DATE, DATE) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.recent_coach_lines(UUID, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coach_lines_between(UUID, DATE, DATE) TO service_role;
GRANT EXECUTE ON FUNCTION public.recent_coach_lines(UUID, INT) TO service_role;
