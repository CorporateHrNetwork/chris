-- Zermatt month-end payroll exceptions for the deactivation period.
CREATE FUNCTION public.chris_monthly_payroll_deactivation(p_org text, p_employee text, p_start date, p_end date)
RETURNS TABLE (has_deactivation boolean, permits_inclusion boolean)
LANGUAGE sql STABLE SET search_path TO pg_catalog,public,pg_temp AS $$
 WITH deactivations AS (
   SELECT d.id, d."createdAt" FROM employee_lifecycle_events d
    WHERE d."organizationId"=p_org AND d."employeeId"=p_employee AND d."eventType"='DEACTIVATED'
      AND d."effectiveDate">=date_trunc('month',p_start) AND d."effectiveDate"<p_end+1
 )
 SELECT EXISTS (SELECT 1 FROM deactivations),
        EXISTS (SELECT 1 FROM deactivations) AND (
          EXISTS (SELECT 1 FROM attendance_payroll_inputs a
                   WHERE a."organizationId"=p_org AND a."employeeId"=p_employee
                     AND a."periodStart"=p_start AND a."periodEnd"=p_end
                     AND a."workedDays">=0 AND a."recordedByUserId" IS NOT NULL)
          OR EXISTS (SELECT 1 FROM employee_lifecycle_events r
                      WHERE r."organizationId"=p_org AND r."employeeId"=p_employee
                        AND r."eventType"='REACTIVATED' AND r."effectiveDate"<p_end+1
                        AND NOT EXISTS (SELECT 1 FROM deactivations d WHERE (d."createdAt",d.id)>=(r."createdAt",r.id)))
        );
$$;

CREATE FUNCTION public.chris_blocks_deactivated_monthly_payroll(
 p_org text, p_employee text, p_start date, p_end date, p_details jsonb, p_inactive boolean
) RETURNS boolean LANGUAGE sql STABLE SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT NOT d.permits_inclusion AND (d.has_deactivation OR
   (p_inactive AND NOT chris_has_documented_exit_payroll(p_org,p_employee,p_start,p_end,p_details)))
 FROM chris_monthly_payroll_deactivation(p_org,p_employee,p_start,p_end) d;
$$;

CREATE OR REPLACE FUNCTION public.chris_guard_deactivated_payroll_line() RETURNS TRIGGER LANGUAGE plpgsql SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE v_start DATE; v_end DATE;
BEGIN
 SELECT p."periodStart",p."periodEnd" INTO v_start,v_end FROM payroll_runs r JOIN payroll_periods p ON p.id=r."periodId" AND p."organizationId"=r."organizationId" JOIN organizations o ON o.id=r."organizationId" WHERE r.id=NEW."runId" AND r."organizationId"=NEW."organizationId" AND o.slug='zermatt-liquor-limited';
 IF v_start IS NULL THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM employees e WHERE e."organizationId"=NEW."organizationId" AND e.id=NEW."employeeId" AND chris_blocks_deactivated_monthly_payroll(e."organizationId",e.id,v_start,v_end,NEW.details,e.status::text='INACTIVE')) THEN
 RAISE EXCEPTION 'DEACTIVATED_EMPLOYEE_PAYROLL_EXCLUDED: employee cannot appear in the deactivation month payroll; recalculate payroll.';
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.chris_guard_deactivated_payroll_approval() RETURNS TRIGGER LANGUAGE plpgsql SET search_path TO pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.status IN ('PENDING_APPROVAL','APPROVED') AND NEW.status IS DISTINCT FROM OLD.status AND EXISTS(
 SELECT 1 FROM payroll_run_lines l JOIN employees e ON e.id=l."employeeId" AND e."organizationId"=l."organizationId" JOIN payroll_periods p ON p.id=NEW."periodId" AND p."organizationId"=NEW."organizationId" JOIN organizations o ON o.id=NEW."organizationId"
 WHERE l."runId"=NEW.id AND l."organizationId"=NEW."organizationId" AND o.slug='zermatt-liquor-limited' AND chris_blocks_deactivated_monthly_payroll(e."organizationId",e.id,p."periodStart",p."periodEnd",l.details,e.status::text='INACTIVE')
 ) THEN RAISE EXCEPTION 'DEACTIVATED_EMPLOYEE_PAYROLL_EXCLUDED: return payroll for correction and recalculate before approval.'; END IF;
 RETURN NEW;
END $$;
