CREATE TABLE public.zermatt_internal_handbooks (
  "organizationId" text PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  "fileName" text NOT NULL,
  content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 10485760),
  "uploadedAt" timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE public.zermatt_internal_handbooks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.zermatt_internal_handbooks FROM PUBLIC;
