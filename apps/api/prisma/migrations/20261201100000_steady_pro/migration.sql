-- Steady Pro: the server's copy of a person's subscription (RevenueCat is the source of truth).
ALTER TABLE "User" ADD COLUMN "proSource" TEXT;
ALTER TABLE "User" ADD COLUMN "proExpiresAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "proProductId" TEXT;
ALTER TABLE "User" ADD COLUMN "proInTrial" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "proWillRenew" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "proCheckedAt" TIMESTAMP(3);

-- True when the person has Steady Pro right now. The coach Edge Functions call it with the
-- service role before any AI call. A short grace window covers a renewal that is a few minutes late.
CREATE OR REPLACE FUNCTION public.has_pro(p_auth_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM "User"
    WHERE "authId" = p_auth_id::text
      AND (
        "proSource" = 'comp'
        OR ("proSource" = 'revenuecat' AND "proExpiresAt" > now() - interval '10 minutes')
      )
  );
$$;

REVOKE ALL ON FUNCTION public.has_pro(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_pro(UUID) TO service_role;
