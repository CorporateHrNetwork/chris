const crypto = require("crypto");

const STATUS_MAP = {
  Active: "ACTIVE",
  Probation: "PROBATION",
  Leave: "LEAVE",
  Suspended: "SUSPENDED",
  Terminated: "TERMINATED",
  Resigned: "RESIGNED",
  Retired: "RETIRED",
  Inactive: "INACTIVE",
};

const EMPLOYMENT_TYPES = [
  "Full-Time",
  "Part-Time",
  "Expatriate",
  "NYSC / Internship",
  "Domestic Staff - Housekeeper",
];

const EMPLOYMENT_TYPE_ALIASES = new Map([
  ["full-time", "Full-Time"],
  ["full time", "Full-Time"],
  ["full-time-employment", "Full-Time"],
  ["full time employment", "Full-Time"],
  ["part-time", "Part-Time"],
  ["part time", "Part-Time"],
  ["part-time-employment", "Part-Time"],
  ["part time employment", "Part-Time"],
  ["expatriate", "Expatriate"],
  ["nysc / internship", "NYSC / Internship"],
  ["nysc/internship", "NYSC / Internship"],
  ["nysc internship", "NYSC / Internship"],
  ["internship", "NYSC / Internship"],
  ["domestic staff - housekeeper", "Domestic Staff - Housekeeper"],
]);

const ZERMATT_SLUG = "zermatt-liquor-limited";
const ZERMATT_EMPLOYMENT_TYPE_ALIASES = new Map([
  ["full-time", "Full-Time"],
  ["full time", "Full-Time"],
  ["full-time-employment", "Full-Time"],
  ["full time employment", "Full-Time"],
  ["part-time", "Part-time"],
  ["part time", "Part-time"],
  ["part-time-employment", "Part-time"],
  ["part time employment", "Part-time"],
  ["expatriate", "Expatriate"],
  ["nysc / internship", "NYSC/Internship"],
  ["nysc/internship", "NYSC/Internship"],
  ["nysc internship", "NYSC/Internship"],
  ["internship", "NYSC/Internship"],
]);

const ERROR_DEFINITIONS = {
  EMPLOYEE_REQUIRED_FIELDS_MISSING: [
    400,
    "Please complete all required employee fields.",
  ],
  INVALID_EMPLOYEE_GENDER: [400, "Select a valid employee gender."],
  INVALID_EMPLOYEE_NAME: [
    400,
    "Please enter at least the employee's first and last name.",
  ],
  EMPLOYEE_EMAIL_ALREADY_EXISTS: [
    409,
    "An employee with this email address already exists.",
  ],
  INVALID_NIN: [400, "Enter a valid 11-digit Nigerian National Identification Number."],
  DUPLICATE_EMPLOYEE_NIN: [409, "This NIN is already assigned to another employee."],
  INVALID_EMPLOYEE_DEPARTMENT: [
    400,
    "Select an active department from your organization's CHRIS structure.",
  ],
  INVALID_EMPLOYEE_DESIGNATION: [
    400,
    "Select an active designation mapped to the selected department.",
  ],
  EMPLOYMENT_LEVEL_MAPPING_REQUIRED: [
    400,
    "Map the selected designation to an Employment Level before creating the employee.",
  ],
  INVALID_EMPLOYEE_LOCATION: [
    400,
    "Select an active work location from your organization's CHRIS location catalogue.",
  ],
  INVALID_EMPLOYEE_EMPLOYMENT_TYPE: [
    400,
    "Select a valid Employment Type from the CHRIS employment catalogue.",
  ],
  INVALID_EMPLOYEE_COST_CENTRE: [
    400,
    "Select an active Cost Centre / Operating Unit from your organization's CHRIS structure.",
  ],
  INVALID_EMPLOYEE_HIRE_DATE: [
    400,
    "Enter a valid Hire Date in YYYY-MM-DD format.",
  ],
  INVALID_OPENING_SALARY_RATE: [
    400,
    "Enter a valid opening Monthly Gross Salary greater than zero.",
  ],
  INVALID_OPENING_SALARY_EFFECTIVE_DATE: [
    400,
    "Enter a valid Salary Effective From date in YYYY-MM-DD format.",
  ],
  EMPLOYEE_NUMBER_SEQUENCE_EXHAUSTED: [
    409,
    "The current CHRIS employee number range has been exhausted. Extend the employee number format before creating another employee.",
  ],
};

function employeeCreationError(code) {
  const definition = ERROR_DEFINITIONS[code];
  const error = new Error(code);
  error.code = code;
  error.statusCode = definition?.[0] || 400;
  error.safeMessage = definition?.[1] || "Unable to create employee.";
  error.isEmployeeCreationError = true;
  return error;
}

function normalizeOpeningSalaryRate(value, fallbackDate) {
  if (!value || typeof value !== "object") return null;

  const amount = Number(value.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw employeeCreationError("INVALID_OPENING_SALARY_RATE");
  }

  const tspPercentage = String(value.tspPercentage ?? "").trim();
  if (tspPercentage && (!/^\d+(?:\.\d{1,2})?$/.test(tspPercentage) || Number(tspPercentage) > 100)) {
    throw employeeCreationError("INVALID_OPENING_SALARY_RATE");
  }
  const currency = String(value.currency || "NGN").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw employeeCreationError("INVALID_OPENING_SALARY_RATE");
  }

  const effectiveFrom = String(value.effectiveFrom || fallbackDate || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) {
    throw employeeCreationError("INVALID_OPENING_SALARY_EFFECTIVE_DATE");
  }
  const parsed = new Date(`${effectiveFrom}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== effectiveFrom) {
    throw employeeCreationError("INVALID_OPENING_SALARY_EFFECTIVE_DATE");
  }

  return {
    amount,
    currency,
    tspPercentage: tspPercentage === "" ? null : Number(tspPercentage),
    effectiveFrom,
    reason:
      String(value.reason || "Opening salary rate from employee creation").trim() ||
      "Opening salary rate from employee creation",
  };
}

function normalizeEmployeeName(value) {
  const nameParts = String(value || "").trim().split(/\s+/).filter(Boolean);
  if (nameParts.length < 2) return null;
  return {
    firstName: nameParts[0],
    middleName: nameParts.length > 2 ? nameParts.slice(1, -1).join(" ") : null,
    lastName: nameParts[nameParts.length - 1],
  };
}

function normalizeEmploymentType(value) {
  const raw = String(value || "").trim().replace(/\s+/g, " ");
  if (!raw) return null;
  return EMPLOYMENT_TYPE_ALIASES.get(raw.toLowerCase()) || null;
}

function normalizeZermattEmploymentType(value) {
  const raw = String(value || "").trim().replace(/\s+/g, " ");
  if (!raw) return null;
  return ZERMATT_EMPLOYMENT_TYPE_ALIASES.get(raw.toLowerCase()) || null;
}

function normalizeCreationPayload(input = {}) {
  const requiredValues = [
    input.name,
    input.departmentId,
    input.designationId,
    input.locationId,
  ];
  if (requiredValues.some((value) => !String(value || "").trim())) {
    throw employeeCreationError("EMPLOYEE_REQUIRED_FIELDS_MISSING");
  }

  const name = normalizeEmployeeName(input.name);
  const gender = String(input.gender || "UNSPECIFIED").trim().toUpperCase();
  if (!["MALE", "FEMALE", "OTHER", "UNSPECIFIED"].includes(gender)) {
    throw employeeCreationError("INVALID_EMPLOYEE_GENDER");
  }
  if (!name) throw employeeCreationError("INVALID_EMPLOYEE_NAME");

  const rawEmploymentType = String(input.employmentType || "").trim();
  const employmentType = normalizeEmploymentType(rawEmploymentType);
  if (rawEmploymentType && !employmentType) {
    throw employeeCreationError("INVALID_EMPLOYEE_EMPLOYMENT_TYPE");
  }

  const hireDateValue = String(input.hireDate || "").trim();
  let hireDate = null;
  if (hireDateValue) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(hireDateValue)) {
      throw employeeCreationError("INVALID_EMPLOYEE_HIRE_DATE");
    }
    hireDate = new Date(`${hireDateValue}T00:00:00.000Z`);
    if (
      Number.isNaN(hireDate.getTime()) ||
      hireDate.toISOString().slice(0, 10) !== hireDateValue
    ) {
      throw employeeCreationError("INVALID_EMPLOYEE_HIRE_DATE");
    }
  }

  return {
    ...name,
    departmentId: String(input.departmentId).trim(),
    designationId: String(input.designationId).trim(),
    locationId: String(input.locationId).trim(),
    costCentreId: String(input.costCentreId || "").trim() || null,
    employmentType,
    email: String(input.email || "").trim().toLowerCase() || null,
    phone: String(input.phone || "").trim() || null,
    gender,
    status: STATUS_MAP[input.status || "Active"] || "ACTIVE",
    hireDate,
    nationalIdentificationNumber: String(input.nationalIdentificationNumber || "").trim() || null,
  };
}

function loadDefaultDependencies() {
  return {
    prisma: require("../config/prisma"),
    resolveEmploymentLevelFromDesignation:
      require("./designationEmploymentLevelService")
        .resolveEmploymentLevelFromDesignation,
    provisionNewEmployeeEntitlements:
      require("./leaveEntitlementProvisioningService")
        .provisionNewEmployeeEntitlements,
    assertTenantNinAvailable:
      require("./employeeIdentityService").assertTenantNinAvailable,
  };
}

async function createEmployeeWithDependencies(
  { organizationId, actorUserId, input, requiresHeadHrReview = false },
  dependencies
) {
  const {
    prisma,
    resolveEmploymentLevelFromDesignation,
    provisionNewEmployeeEntitlements,
    assertTenantNinAvailable,
  } = dependencies;
  const payload = normalizeCreationPayload(input);
  const openingSalaryRate = normalizeOpeningSalaryRate(
    input?.openingSalaryRate,
    payload.hireDate
      ? payload.hireDate.toISOString().slice(0, 10)
      : new Date().toISOString().slice(0, 10)
  );

  if (payload.email) {
    const duplicateEmail = await prisma.employee.findFirst({
      where: { organizationId, email: payload.email },
      select: { id: true, employeeNumber: true },
    });
    if (duplicateEmail) {
      throw employeeCreationError("EMPLOYEE_EMAIL_ALREADY_EXISTS");
    }
  }

  let normalizedNin = null;
  if (payload.nationalIdentificationNumber) {
    try {
      normalizedNin = await assertTenantNinAvailable(prisma, {
        organizationId,
        employeeId: "__new_employee__",
        value: payload.nationalIdentificationNumber,
      });
    } catch (error) {
      throw employeeCreationError(error.code === "DUPLICATE_EMPLOYEE_NIN" ? "DUPLICATE_EMPLOYEE_NIN" : "INVALID_NIN");
    }
  }

  const department = await prisma.department.findFirst({
    where: { id: payload.departmentId, organizationId, isActive: true },
    select: { id: true, name: true, code: true, isActive: true },
  });
  if (!department) throw employeeCreationError("INVALID_EMPLOYEE_DEPARTMENT");

  const designation = await prisma.designation.findFirst({
    where: {
      id: payload.designationId,
      organizationId,
      isActive: true,
      OR: [
        { departmentId: department.id },
        { departmentEligibility: { some: { departmentId: department.id, organizationId } } },
      ],
    },
    select: {
      id: true,
      name: true,
      code: true,
      departmentId: true,
      careerLevel: true,
      isActive: true,
      departmentEligibility: { select: { departmentId: true } },
    },
  });
  if (!designation) throw employeeCreationError("INVALID_EMPLOYEE_DESIGNATION");

  try {
    await resolveEmploymentLevelFromDesignation({
      organizationId,
      designationId: designation.id,
    });
  } catch (error) {
    if (error.message === "EMPLOYMENT_LEVEL_MAPPING_REQUIRED") {
      throw employeeCreationError("EMPLOYMENT_LEVEL_MAPPING_REQUIRED");
    }
    throw error;
  }

  const location = await prisma.organizationLocation.findFirst({
    where: { id: payload.locationId, organizationId, isActive: true },
    select: {
      id: true,
      name: true,
      code: true,
      type: true,
      city: true,
      state: true,
      country: true,
      isActive: true,
    },
  });
  if (!location) throw employeeCreationError("INVALID_EMPLOYEE_LOCATION");

  let costCentre = null;
  if (payload.costCentreId) {
    const now = new Date();
    costCentre = await prisma.costCentre.findFirst({
      where: {
        id: payload.costCentreId,
        organizationId,
        status: "ACTIVE",
        effectiveFrom: { lte: now },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }],
      },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        effectiveFrom: true,
        effectiveTo: true,
      },
    });
    if (!costCentre) throw employeeCreationError("INVALID_EMPLOYEE_COST_CENTRE");
  }

  return prisma.$transaction(async (tx) => {
    const sequenceOwner = await tx.organization.update({
      where: { id: organizationId },
      data: { employeeNumberSequence: { increment: 1 } },
      select: { employeeNumberSequence: true, slug: true },
    });
    const nextNumber = sequenceOwner.employeeNumberSequence;
    if (nextNumber > 999999) {
      throw employeeCreationError("EMPLOYEE_NUMBER_SEQUENCE_EXHAUSTED");
    }

    let persistedEmploymentType = payload.employmentType;
    if (
      sequenceOwner.slug === ZERMATT_SLUG &&
      String(input.employmentType || "").trim()
    ) {
      persistedEmploymentType = normalizeZermattEmploymentType(input.employmentType);
      if (!persistedEmploymentType) {
        throw employeeCreationError("INVALID_EMPLOYEE_EMPLOYMENT_TYPE");
      }
    }

    const employeeNumberPrefix =
      sequenceOwner.slug === ZERMATT_SLUG ? "ZLL" : "CHR";
    const employeeNumber =
      `${employeeNumberPrefix}${String(nextNumber).padStart(6, "0")}`;
    const employee = await tx.employee.create({
      data: {
        organizationId,
        departmentId: department.id,
        designationId: designation.id,
        locationId: location.id,
        costCentreId: costCentre?.id || null,
        employmentType: persistedEmploymentType,
        employeeNumber,
        firstName: payload.firstName,
        middleName: payload.middleName,
        lastName: payload.lastName,
        email: payload.email,
        phone: payload.phone,
        ...(normalizedNin ? { nationalIdentificationNumber: normalizedNin } : {}),
        gender: payload.gender,
        status: payload.status,
        ...(requiresHeadHrReview && sequenceOwner.slug === ZERMATT_SLUG
          ? { newHireSubmittedByUserId: actorUserId }
          : {}),
        ...(payload.hireDate ? { hireDate: payload.hireDate } : {}),
      },
      include: { department: true, designation: true, location: true, costCentre: true },
    });

    if (openingSalaryRate) {
      const salaryRateId = crypto.randomUUID();
      const zermatt = sequenceOwner.slug === ZERMATT_SLUG;
      const salarySplit = zermatt
        ? require("./zermattSalarySplit").splitSalary({
            fullMonthlyGross: openingSalaryRate.amount,
            employmentType: employee.employmentType,
            hireDate: employee.hireDate,
            periodMonth: String(openingSalaryRate.effectiveFrom).slice(0, 7),
          })
        : null;
      const mainPayrollAmount = salarySplit?.endMonthGross ?? openingSalaryRate.amount;
      const fullMonthlyGross = salarySplit?.fullMonthlyGross ?? null;
      await tx.$executeRawUnsafe(
        `INSERT INTO "payroll_salary_rates"
          ("id","organizationId","employeeId","amount","fullMonthlyGross","currency","frequency","effectiveFrom","effectiveTo","status","reason","createdByUserId")
         VALUES ($1,$2,$3,$4,$5,$6,'MONTHLY',$7::date,NULL,'ACTIVE',$8,$9)`,
        salaryRateId,
        organizationId,
        employee.id,
        mainPayrollAmount,
        fullMonthlyGross,
        openingSalaryRate.currency,
        openingSalaryRate.effectiveFrom,
        openingSalaryRate.reason,
        actorUserId || null
      );

      await tx.organizationAudit.create({
        data: {
          organizationId,
          actorUserId: actorUserId || null,
          entityType: "PayrollSalaryRate",
          entityId: salaryRateId,
          action: "CREATED",
          newValue: {
            employeeNumber: employee.employeeNumber,
            amount: mainPayrollAmount,
            fullMonthlyGross,
            transportSupportBasis: salarySplit?.normalMidMonth ?? null,
            policyVersion: salarySplit?.policyVersion ?? null,
            currency: openingSalaryRate.currency,
            frequency: "MONTHLY",
            effectiveFrom: openingSalaryRate.effectiveFrom,
            effectiveTo: null,
            status: "ACTIVE",
          },
          reason: openingSalaryRate.reason,
        },
      });
    }

    if (openingSalaryRate && sequenceOwner.slug === ZERMATT_SLUG) {
      await require("./transportBenefitOnboardingService").createOpeningBenefitBasis(tx, {
        organizationId, actorUserId, employee, salary: openingSalaryRate,
      });
    }

    // Bulk imports store the governed level override and onboarding sections
    // in the same transaction as the employee and opening salary authority.
    const requestedLevel = input.openingEmploymentLevelNumber == null
      ? null : Number(input.openingEmploymentLevelNumber);
    if (requestedLevel != null && requestedLevel !== designation.careerLevel) {
      const level = await tx.organizationEmploymentLevel.findUnique({
        where: { organizationId_levelNumber: { organizationId, levelNumber: requestedLevel } },
        select: { levelNumber: true, code: true, name: true, isActive: true },
      });
      if (!level?.isActive) throw employeeCreationError("INVALID_EMPLOYMENT_LEVEL");
      const effectiveFrom = payload.hireDate && payload.hireDate <= new Date()
        ? payload.hireDate : new Date();
      const assigned = await tx.employeeEmploymentLevelAssignment.create({
        data: {
          organizationId,
          employeeId: employee.id,
          levelNumber: requestedLevel,
          effectiveFrom,
          reason: "Initial Employment Level specified in authorized bulk onboarding",
          performedByUserId: actorUserId || null,
        },
      });
      await tx.organizationAudit.create({
        data: {
          organizationId,
          actorUserId: actorUserId || null,
          entityType: "EmployeeEmploymentLevelAssignment",
          entityId: assigned.id,
          action: "EMPLOYEE_EMPLOYMENT_LEVEL_OVERRIDE_ASSIGNED",
          previousValue: { levelNumber: designation.careerLevel, source: "DESIGNATION_DEFAULT" },
          newValue: { levelNumber: level.levelNumber, code: level.code, name: level.name, source: "BULK_ONBOARDING" },
          reason: "Authorized bulk onboarding selected an active Employment Level different from the designation default.",
        },
      });
    }

    if (input.onboardingTemplateId && input.onboardingSectionData) {
      const template = await tx.onboardingWorkflowTemplate.findFirst({
        where: { id: input.onboardingTemplateId, organizationId, isActive: true },
        select: { id: true, sections: true },
      });
      if (!template) throw employeeCreationError("ONBOARDING_TEMPLATE_REQUIRED");
      const sections = Array.isArray(template.sections) ? template.sections : [];
      const onboarding = await tx.employeeOnboarding.create({
        data: {
          organizationId,
          employeeId: employee.id,
          templateId: template.id,
          createdByUserId: actorUserId || null,
          assignedToUserId: actorUserId || null,
          status: "IN_PROGRESS",
          startedAt: new Date(),
          sectionData: input.onboardingSectionData,
          sectionProgress: Object.fromEntries(sections.map((section) => [
            section.key,
            { completed: false, completedItems: [], totalItems: Array.isArray(section.items) ? section.items.length : 0 },
          ])),
          completionPercent: 0,
          currentStage: sections[0]?.label || null,
        },
      });
      const { createTasksFromTemplate } = require("./employeeOnboardingTaskService");
      await createTasksFromTemplate(tx, {
        organizationId,
        onboardingId: onboarding.id,
        sections,
      });
    }

    await tx.employeeEmploymentEpisode.create({
      data: {
        organizationId,
        employeeId: employee.id,
        sequenceNumber: 1,
        startDate: payload.hireDate || employee.hireDate || employee.createdAt,
        startStatus: employee.status,
        startDepartmentId: employee.departmentId,
        startDesignationId: employee.designationId,
        startLocationId: employee.locationId,
        startReason: "Initial employment",
      },
    });

    await provisionNewEmployeeEntitlements({
      organizationId,
      employeeNumber: employee.employeeNumber,
      actorUserId,
      tx,
    });

    return employee;
  });
}

function createEmployee(args) {
  return createEmployeeWithDependencies(args, loadDefaultDependencies());
}

module.exports = {
  EMPLOYMENT_TYPES,
  createEmployee,
  createEmployeeWithDependencies,
  normalizeCreationPayload,
  normalizeOpeningSalaryRate,
  normalizeEmploymentType,
  normalizeZermattEmploymentType,
};

