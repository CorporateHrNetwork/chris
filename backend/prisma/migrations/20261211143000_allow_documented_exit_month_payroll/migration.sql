-- A completed separation with a matching prorated salary line can be paid
-- in its exit month. An explicit DEACTIVATED event still blocks payroll.
CREATE FUNCTION public.chris_has_documented_exit_payroll(
  p_org text, p_employee text, p_start date, p_end date, p_details jsonb
) RETURNS boolean LANGUAGE sql STABLE SET search_path TO pg_catalog,public,pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
      FROM employee_exit_processes x
      JOIN employees e ON e.id = x."employeeId" AND e."organizationId" = x."organizationId"
     WHERE x."organizationId" = p_org AND x."employeeId" = p_employee
       AND x.status = 'COMPLETED' AND x."lastWorkingDay" = e."exitDate"
       AND e."exitDate"::date BETWEEN p_start AND p_end
       AND p_details #>> '{attendance,exitProration,lastWorkingDay}' = e."exitDate"::date::text
       AND p_details #>> '{attendance,exitProration,source}' IN ('EXIT_LAST_WORKING_DAY', 'EXIT_VERIFIED_WORKED_DAYS')
  );
$$;

CREATE OR REPLACE FUNCTION public.chris_guard_deactivated_payroll_line() RETURNS TRIGGER LANGUAGE plpgsql SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE v_start DATE; v_end DATE;
BEGIN
 SELECT p."periodStart",p."periodEnd" INTO v_start,v_end FROM payroll_runs r JOIN payroll_periods p ON p.id=r."periodId" AND p."organizationId"=r."organizationId" JOIN organizations o ON o.id=r."organizationId" WHERE r.id=NEW."runId" AND r."organizationId"=NEW."organizationId" AND o.slug='zermatt-liquor-limited';
 IF v_start IS NULL THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM employees e WHERE e."organizationId"=NEW."organizationId" AND e.id=NEW."employeeId" AND ((e.status::text='INACTIVE' AND NOT chris_has_documented_exit_payroll(e."organizationId",e.id,v_start,v_end,NEW.details)) OR EXISTS(SELECT 1 FROM employee_lifecycle_events d WHERE d."organizationId"=e."organizationId" AND d."employeeId"=e.id AND d."eventType"::text='DEACTIVATED' AND d."effectiveDate">=date_trunc('month',v_start) AND d."effectiveDate"<date_trunc('month',v_end)+interval '1 month'))) THEN
 RAISE EXCEPTION 'DEACTIVATED_EMPLOYEE_PAYROLL_EXCLUDED: employee cannot appear in the deactivation month payroll; recalculate payroll.';
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.chris_guard_deactivated_payroll_approval() RETURNS TRIGGER LANGUAGE plpgsql SET search_path TO pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.status IN ('PENDING_APPROVAL','APPROVED') AND NEW.status IS DISTINCT FROM OLD.status AND EXISTS(
 SELECT 1 FROM payroll_run_lines l JOIN employees e ON e.id=l."employeeId" AND e."organizationId"=l."organizationId" JOIN payroll_periods p ON p.id=NEW."periodId" AND p."organizationId"=NEW."organizationId" JOIN organizations o ON o.id=NEW."organizationId"
 WHERE l."runId"=NEW.id AND l."organizationId"=NEW."organizationId" AND o.slug='zermatt-liquor-limited' AND ((e.status::text='INACTIVE' AND NOT chris_has_documented_exit_payroll(e."organizationId",e.id,p."periodStart",p."periodEnd",l.details)) OR EXISTS(SELECT 1 FROM employee_lifecycle_events d WHERE d."organizationId"=e."organizationId" AND d."employeeId"=e.id AND d."eventType"::text='DEACTIVATED' AND d."effectiveDate">=date_trunc('month',p."periodStart") AND d."effectiveDate"<date_trunc('month',p."periodEnd")+interval '1 month'))
 ) THEN RAISE EXCEPTION 'DEACTIVATED_EMPLOYEE_PAYROLL_EXCLUDED: return payroll for correction and recalculate before approval.'; END IF;
 RETURN NEW;
END $$;
