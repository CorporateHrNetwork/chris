CREATE TABLE public.separation_letter_evidence (
  id text PRIMARY KEY,
  "organizationId" text NOT NULL,
  "exitProcessId" text NOT NULL,
  note text,
  "fileName" text,
  "contentType" text,
  content bytea,
  CONSTRAINT separation_letter_evidence_exit_fkey FOREIGN KEY ("organizationId", "exitProcessId")
    REFERENCES public.employee_exit_processes ("organizationId", id) ON DELETE CASCADE,
  CONSTRAINT separation_letter_evidence_required CHECK (note IS NOT NULL OR content IS NOT NULL),
  CONSTRAINT separation_letter_evidence_file_check CHECK (
    (content IS NULL AND "fileName" IS NULL AND "contentType" IS NULL) OR
    (content IS NOT NULL AND "fileName" IS NOT NULL AND "contentType" IS NOT NULL AND "contentType" IN ('application/pdf', 'image/png', 'image/jpeg') AND octet_length(content) BETWEEN 1 AND 5242880)
  )
);
CREATE INDEX separation_letter_evidence_exit_idx ON public.separation_letter_evidence ("organizationId", "exitProcessId");
ALTER TABLE public.separation_letter_evidence ENABLE ROW LEVEL SECURITY;
