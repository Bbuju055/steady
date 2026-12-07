-- Photos of a plan, for imports from the camera or photo library. Each is resized,
-- re-encoded and stripped of metadata by the API before it is stored, read once by the
-- parser, then deleted.
CREATE TABLE "ImportPhoto" (
    "id" TEXT NOT NULL,
    "importId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "mimeType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportPhoto_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ImportPhoto_importId_position_key" ON "ImportPhoto"("importId", "position");

ALTER TABLE "ImportPhoto" ADD CONSTRAINT "ImportPhoto_importId_fkey" FOREIGN KEY ("importId") REFERENCES "ImportJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The parse-plan Edge Function reads an import's photos with the service role, only after
-- it has claimed that import (claim_import_parse).
CREATE OR REPLACE FUNCTION public.import_photos(p_import_id TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    jsonb_agg(jsonb_build_object('mimeType', "mimeType", 'data', replace(encode("data", 'base64'), E'\n', '')) ORDER BY "position"),
    '[]'::jsonb
  )
  FROM "ImportPhoto"
  WHERE "importId" = p_import_id;
$$;

REVOKE ALL ON FUNCTION public.import_photos(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_photos(TEXT) TO service_role;
