ALTER TABLE "employees"
  ADD COLUMN "newHireSubmittedByUserId" TEXT,
  ADD COLUMN "newHireApprovedByUserId" TEXT,
  ADD COLUMN "newHireApprovedAt" TIMESTAMP(3);

CREATE INDEX "employees_pending_new_hire_review_idx"
  ON "employees" ("organizationId", "locationId")
  WHERE "newHireSubmittedByUserId" IS NOT NULL AND "newHireApprovedAt" IS NULL;
