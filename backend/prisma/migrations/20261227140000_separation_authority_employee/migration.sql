ALTER TABLE "employee_exit_processes"
  ADD COLUMN "terminationAuthorityEmployeeId" TEXT,
  ADD CONSTRAINT "exit_authority_employee_fk" FOREIGN KEY ("organizationId", "terminationAuthorityEmployeeId")
    REFERENCES "employees" ("organizationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
