import { formatEmployeeStatus } from "../../utils/employeeStatus";
import EmployeeStatusBadge from "../common/StatusBadge";
import { useEffect, useRef, useState } from "react";
import {
  useNavigate,
  useParams,
  useLocation,
  useSearchParams,
} from "react-router-dom";
import {
  buildEmployeeProfileTarget,
  getEmployeeProfileAction,
} from "../../utils/employeeProfileRoute";

import {
  apiRequest,
  getStoredOrganization,
} from "../../services/api";

import EmploymentServiceSummary from "./EmploymentServiceSummary";
import EmployeeLeaveProfilePanel from "../leave/EmployeeLeaveProfilePanel";

function EmployeeProfile() {
  const { employeeNumber } = useParams();

  const navigate = useNavigate();

  const location =
    useLocation();

  const [searchParams] = useSearchParams();
  const requestedProfileAction = getEmployeeProfileAction(searchParams);
  const handledProfileAction = useRef("");
  const promotionWorkflowRef = useRef(null);
  const transferWorkflowRef = useRef(null);
  const leaveProfileRef = useRef(null);

  const activateProfileAction = (action) => {
    setActiveQuickAction(action);
    navigate(buildEmployeeProfileTarget(employeeNumber, action), {
      state: location.state,
    });
  };

  const clearRouteProfileAction = () => {
    if (requestedProfileAction) {
      navigate(buildEmployeeProfileTarget(employeeNumber), {
        replace: true,
        state: location.state,
      });
    }
  };
  const [profile, setProfile] =
    useState(null);
  const [onboardingRecord, setOnboardingRecord] = useState(null);

  const [formData, setFormData] =
    useState(null);

  const [loading, setLoading] =
    useState(true);

  const [saving, setSaving] =
    useState(false);

  const [editing, setEditing] =
    useState(false);
  const [activeQuickAction, setActiveQuickAction] = useState("");

  const [editCatalog, setEditCatalog] = useState([]);
  const [editDepartments, setEditDepartments] = useState([]);
  const [employmentTypes, setEmploymentTypes] = useState([]);
  const [employmentLevels, setEmploymentLevels] = useState([]);
  const [employmentLevelState, setEmploymentLevelState] = useState(null);
  const [employmentLevelForm, setEmploymentLevelForm] = useState({
    levelNumber: "",
    useDesignationDefault: false,
    effectiveDate: new Date().toISOString().slice(0, 10),
    reason: "",
    notes: "",
  });
  const employmentLevelChangePending = employmentLevelForm.useDesignationDefault
    ? employmentLevelState?.effective?.source === "EMPLOYEE_OVERRIDE"
    : Boolean(employmentLevelForm.levelNumber) &&
      String(employmentLevelForm.levelNumber) !==
        String(employmentLevelState?.effective?.levelNumber ?? "");
  const jobChangePending = Boolean(profile && formData && (
    formData.departmentId !== profile.departmentId ||
    formData.designationId !== profile.designationId
  ));
  const employmentTypeChangePending = Boolean(profile && formData &&
    formData.employmentType !== profile.employmentType);

  const [error, setError] =
    useState("");

  const [success, setSuccess] =
    useState("");
  const leaveProfileOpen = requestedProfileAction === "leave";
  /*
  ============================================================
  EMPLOYMENT CONFIRMATION STATE
  ============================================================
  */

  const [
    confirmationOpen,
    setConfirmationOpen,
  ] = useState(false);

  const [
    confirmationSaving,
    setConfirmationSaving,
  ] = useState(false);

  const [
    confirmationForm,
    setConfirmationForm,
  ] = useState({
    effectiveDate:
      new Date()
        .toISOString()
        .slice(0, 10),

    reason:
      "Employment confirmed",

    notes: "",
  });
  /*
  ============================================================
  EMPLOYEE SUSPENSION STATE
  ============================================================
  */

  const [
    suspensionOpen,
    setSuspensionOpen,
  ] = useState(false);

  const [
    suspensionSaving,
    setSuspensionSaving,
  ] = useState(false);

  const [
    suspensionForm,
    setSuspensionForm,
  ] = useState({
    effectiveDate:
      new Date()
        .toISOString()
        .slice(0, 10),

    suspensionEndDate: "",

    reason: "",

    notes: "",
  });
  /*
  ============================================================
  EMPLOYEE REACTIVATION STATE
  ============================================================
  */

  const [
    reactivationOpen,
    setReactivationOpen,
  ] = useState(false);

  const [
    reactivationSaving,
    setReactivationSaving,
  ] = useState(false);

  const [
    reactivationForm,
    setReactivationForm,
  ] = useState({
    effectiveDate:
      new Date()
        .toISOString()
        .slice(0, 10),

    reason: "",

    notes: "",
  });

  /*
  ============================================================
  EMPLOYEE DEACTIVATION STATE
  ============================================================
  */

  const [
    deactivationOpen,
    setDeactivationOpen,
  ] = useState(false);

  const [
    deactivationSaving,
    setDeactivationSaving,
  ] = useState(false);

  const [
    deactivationForm,
    setDeactivationForm,
  ] = useState({
    effectiveDate:
      new Date()
        .toISOString()
        .slice(0, 10),

    reason: "",

    notes: "",
  });

  /*
  ============================================================
  EMPLOYMENT HISTORY STATE
  ============================================================
  */

  const [
    lifecycleHistory,
    setLifecycleHistory,
  ] = useState([]);

  const [
    lifecycleLoading,
    setLifecycleLoading,
  ] = useState(true);

  const [
    lifecycleError,
    setLifecycleError,
  ] = useState("");

  /*
  ============================================================
  EMPLOYMENT EPISODES STATE
  ============================================================
  */

  const [
    employmentEpisodes,
    setEmploymentEpisodes,
  ] = useState([]);

  const [
    episodesLoading,
    setEpisodesLoading,
  ] = useState(true);

  const [
    episodesError,
    setEpisodesError,
  ] = useState("");
  /*
  ============================================================
  EMPLOYEE TRANSFER STATE
  ============================================================
  */

  const [
    transferOpen,
    setTransferOpen,
  ] = useState(false);

  const [
    transferSaving,
    setTransferSaving,
  ] = useState(false);

  const [
    locations,
    setLocations,
  ] = useState([]);

  const [
    transferForm,
    setTransferForm,
  ] = useState({
    locationId: "",

    effectiveDate:
      new Date()
        .toISOString()
        .slice(0, 10),

    reason: "",

    notes: "",
  });

  /*
  ============================================================
  EMPLOYEE CAREER PROMOTION STATE
  ============================================================
  */

  const [
    promotionOpen,
    setPromotionOpen,
  ] = useState(false);

  const [
    promotionSaving,
    setPromotionSaving,
  ] = useState(false);

  const [
    promotionOptionsLoading,
    setPromotionOptionsLoading,
  ] = useState(false);

  const [
    promotionOptions,
    setPromotionOptions,
  ] = useState([]);

  const [
    promotionCareer,
    setPromotionCareer,
  ] = useState(null);

  const [
    promotionForm,
    setPromotionForm,
  ] = useState({
    designationId: "",

    effectiveDate:
      new Date()
        .toISOString()
        .slice(0, 10),

    reason: "",

    notes: "",
  });

  /*
  ============================================================
  EMPLOYEE JOB CHANGE / REASSIGNMENT STATE
  ============================================================

  Job Change is separate from:
  - Promotion
  - Location Transfer
  - Employee master-data editing

  It supports:
  - lateral movement
  - department reassignment
  - role reclassification
  - designation correction
  - organizational restructuring
  ============================================================
  */

  const [
    jobChangeOpen,
    setJobChangeOpen,
  ] = useState(false);

  const [
    jobChangeSaving,
    setJobChangeSaving,
  ] = useState(false);

  const [
    jobChangeCatalogLoading,
    setJobChangeCatalogLoading,
  ] = useState(false);

  const [
    jobChangeCatalog,
    setJobChangeCatalog,
  ] = useState([]);

  const [
    jobChangeForm,
    setJobChangeForm,
  ] = useState({
    departmentId: "",
    designationId: "",
    effectiveDate:
      new Date()
        .toISOString()
        .slice(0, 10),
    reason: "",
    notes: "",
  });  const goBackFromProfile = () => {
    const from =
      location?.state?.from;

    if (
      from &&
      String(from).startsWith("/employees")
    ) {
      navigate(from);
      return;
    }

    if (window.history.length > 1) {
      navigate(-1);
      return;
    }

    navigate("/employees/directory");
  };


  const loadProfile = async () => {
    try {
      setLoading(true);
      setError("");

      const [
        result,
        lineManagerResult,
        levelResult,
      ] = await Promise.all([
        apiRequest(
          `/api/employees/${encodeURIComponent(
            employeeNumber
          )}`
        ),
        apiRequest(
          `/api/line-managers/employees/${encodeURIComponent(employeeNumber)}`
        ),
        apiRequest(
          `/api/employees/${encodeURIComponent(employeeNumber)}/employment-level`
        ).catch(() => ({ data: null })),
      ]);

      const employee =
        result.data;

      const normalizedProfile = {
        databaseId:
          employee.id,

        id:
          employee.employeeNumber,

        name: [
          employee.firstName,
          employee.middleName,
          employee.lastName,
        ]
          .filter(Boolean)
          .join(" "),

        department:
          safeDisplayValue(employee.department?.name) || "",

        designation:
          safeDisplayValue(employee.designation?.name) || "",

        departmentId: employee.departmentId || "",
        designationId: employee.designationId || "",
        employmentType: employee.employmentType || "",

        employmentLevel: (() => {
          const level = levelResult?.data?.effective || employee.designation?.employmentLevel;
          if (level) {
            return [level.code || `L${level.levelNumber ?? employee.designation?.careerLevel}`, level.name]
              .filter(Boolean)
              .join(" — ");
          }
          return Number.isInteger(employee.designation?.careerLevel)
            ? `L${employee.designation.careerLevel}`
            : "Not Configured";
        })(),

        employmentLevelNumber:
          levelResult?.data?.effective?.levelNumber ??
          employee.designation?.careerLevel ??
          null,

        employmentLevelSource:
          levelResult?.data?.effective?.source || "DESIGNATION_DEFAULT",

        email:
          employee.email || "",

        phone:
          employee.phone || "",

        gender:
          formatGender(
            employee.gender
          ),

        status:
          formatEmployeeStatus(
            employee.status
          ),

        activeLeave:
          employee.leaveRequests?.[0] || null,

        hireDate:
          employee.hireDate,

        confirmationDate:
          employee.confirmationDate,

        exitDate:
          employee.exitDate,

        suspensionEndDate:
          employee.suspensionEndDate,

        locationId:
          employee.locationId ||
          "",

        locationName:
          safeDisplayValue(employee.location?.name) ||
          "Not Assigned",

        locationCode:
          safeDisplayValue(employee.location?.code) ||
          "",

        lineManagerAssignments:
          lineManagerResult.current
            ? [lineManagerResult.current]
            : [],
      };

      setProfile(
        normalizedProfile
      );
      setEmploymentLevelState(levelResult?.data || null);

      apiRequest("/api/employees/onboarding/status")
        .then((onboardingResult) => {
          const match = (onboardingResult?.data || []).find(
            (record) => record.employee?.employeeNumber === employeeNumber
          );
          setOnboardingRecord(match || null);
        })
        .catch(() => setOnboardingRecord(null));

      setFormData({
        name:
          normalizedProfile.name,

        department:
          normalizedProfile.department,

        designation:
          normalizedProfile.designation,

        departmentId: normalizedProfile.departmentId,
        designationId: normalizedProfile.designationId,
        employmentType: normalizedProfile.employmentType,

        locationId:
          normalizedProfile.locationId,

        email:
          normalizedProfile.email,

        phone:
          normalizedProfile.phone,

        gender:
          normalizeGenderValue(employee.gender),

        status:
          normalizedProfile.status,

        hireDate:
          toDateInput(
            normalizedProfile.hireDate
          ),

        confirmationDate:
          toDateInput(
            normalizedProfile.confirmationDate
          ),

        exitDate:
          toDateInput(
            normalizedProfile.exitDate
          ),
      });
      return levelResult?.data || null;
    } catch (err) {
      console.error(
        "Employee profile error:",
        err
      );

      setError(
        err.message ||
          "CHRIS could not load the employee profile."
      );
    } finally {
      setLoading(false);
    }
  };
  /*
  ============================================================
  LOAD EMPLOYMENT HISTORY
  ============================================================
  */

  const loadLifecycleHistory =
    async () => {
      try {
        setLifecycleLoading(
          true
        );

        setLifecycleError("");

        const result =
          await apiRequest(
            `/api/employees/${encodeURIComponent(
              employeeNumber
            )}/lifecycle`
          );

        setLifecycleHistory(
          result.data || []
        );
      } catch (err) {
        console.error(
          "Employee lifecycle history error:",
          err
        );

        setLifecycleError(
          err.message ||
            "CHRIS could not load employment history."
        );
      } finally {
        setLifecycleLoading(
          false
        );
      }
    };

    /*
  ============================================================
  LOAD EMPLOYMENT EPISODES
  ============================================================
  */

  const loadEmploymentEpisodes =
    async () => {
      try {
        setEpisodesLoading(
          true
        );

        setEpisodesError("");

        const result =
          await apiRequest(
            `/api/employees/${encodeURIComponent(
              employeeNumber
            )}/employment-episodes`
          );

        setEmploymentEpisodes(
          result.data || []
        );
      } catch (err) {
        console.error(
          "Employee employment episodes error:",
          err
        );

        setEpisodesError(
          err.message ||
            "CHRIS could not load employment episodes."
        );
      } finally {
        setEpisodesLoading(
          false
        );
      }
    };

useEffect(() => {
    loadProfile();
    loadLifecycleHistory();
    loadEmploymentEpisodes();
  }, [employeeNumber]);
  const handleChange = (
    event
  ) => {
    const {
      name,
      value,
    } = event.target;

    if (name === "departmentId") {
      const selectedDesignation = editCatalog.find((item) => item.id === formData.designationId);
      const designationEligible = selectedDesignation && (selectedDesignation.eligibleDepartments || [selectedDesignation.department]).some((department) => department?.id === value);
      const designationId = designationEligible ? formData.designationId : "";
      setJobChangeForm((current) => ({ ...current, departmentId: value, designationId }));
    } else if (name === "designationId") {
      setJobChangeForm((current) => ({ ...current, departmentId: formData.departmentId, designationId: value }));
    }

    setFormData(
      (current) => {
        if (name === "departmentId") {
          const department = editDepartments.find((item) => item.id === value) || editCatalog.flatMap((item) => item.eligibleDepartments || [item.department]).find((item) => item?.id === value);
          const selectedDesignation = editCatalog.find((item) => item.id === current.designationId);
          const designationEligible = selectedDesignation && (selectedDesignation.eligibleDepartments || [selectedDesignation.department]).some((candidate) => candidate?.id === value);
          return { ...current, departmentId: value, department: department?.name || "", designationId: designationEligible ? current.designationId : "", designation: designationEligible ? current.designation : "" };
        }
        if (name === "designationId") {
          const designation = editCatalog.find((item) => item.id === value);
          return { ...current, designationId: value, designation: designation?.name || "" };
        }
        return { ...current, [name]: value };
      }
    );
  };

  const handleSave = async (
    event
  ) => {
    event.preventDefault();
    const submittedField = (name, fallback = "") => event.currentTarget.elements.namedItem(name)?.value ?? fallback;
    const submittedJobEffectiveDate = submittedField("jobChangeEffectiveDate", jobChangeForm.effectiveDate);
    const submittedJobReason = String(submittedField("jobChangeReason", jobChangeForm.reason) || "").trim();
    const submittedType = submittedField("employmentType", formData.employmentType);
    const submittedTypeReason = String(submittedField("employmentTypeReason") || "").trim();
    const submittedLevel = submittedField("employmentLevel", employmentLevelForm.useDesignationDefault ? "DEFAULT" : employmentLevelForm.levelNumber);
    const submittedLevelEffectiveFrom = submittedField("employmentLevelEffectiveDate", employmentLevelForm.effectiveDate);
    const submittedLevelReason = String(submittedField("employmentLevelReason", employmentLevelForm.reason) || "").trim();
    const submittedJobNotes = String(submittedField("jobChangeNotes", jobChangeForm.notes) || "").trim();
    const submittedLevelNotes = String(submittedField("employmentLevelNotes", employmentLevelForm.notes) || "").trim();

    if (jobChangePending && (!submittedJobEffectiveDate || !submittedJobReason)) {
      setError("A Job Change effective date and reason are required when Department or Designation changes.");
      return;
    }
    if (employmentTypeChangePending && (!submittedType || !submittedTypeReason)) {
      setError("Select an Employment Type and enter the reason for the change.");
      return;
    }
    if (employmentLevelChangePending && (!submittedLevelEffectiveFrom || !submittedLevelReason || (submittedLevel !== "DEFAULT" && !submittedLevel))) {
      setError("Select the Employment Level effective date and enter the change reason.");
      return;
    }

    const profileFields = ["name", "email", "phone", "gender", "status", "hireDate", "confirmationDate", "exitDate", "locationId", "nationalIdentificationNumber"];
    const profileBaseline = {
      ...profile,
      hireDate: toDateInput(profile.hireDate),
      confirmationDate: toDateInput(profile.confirmationDate),
      exitDate: toDateInput(profile.exitDate),
      gender: profile.gender || "UNSPECIFIED",
      locationId: profile.locationId || "",
    };
    const changedProfile = {};
    for (const field of profileFields) {
      const submittedValue = field === "gender" ? String(formData[field] || "UNSPECIFIED").toUpperCase() : formData[field];
      const existingValue = field === "gender" ? String(profileBaseline[field] || "UNSPECIFIED").toUpperCase() : profileBaseline[field];
      if (String(submittedValue ?? "") !== String(existingValue ?? "")) {
        changedProfile[field] = submittedValue === "" && ["hireDate", "confirmationDate", "exitDate", "nationalIdentificationNumber"].includes(field)
          ? null
          : submittedValue;
      }
    }
    const changes = {};
    if (Object.keys(changedProfile).length) changes.profile = changedProfile;
    if (jobChangePending) changes.jobChange = {
      departmentId: formData.departmentId,
      designationId: formData.designationId,
      reason: submittedJobReason,
      effectiveDate: submittedJobEffectiveDate,
      notes: submittedJobNotes,
    };
    if (employmentTypeChangePending) changes.employmentType = {
      employmentType: submittedType,
      reason: submittedTypeReason,
    };
    if (employmentLevelChangePending) changes.employmentLevel = {
      levelNumber: submittedLevel === "DEFAULT" ? undefined : Number(submittedLevel),
      useDesignationDefault: submittedLevel === "DEFAULT",
      effectiveFrom: submittedLevelEffectiveFrom,
      reason: submittedLevelReason,
      notes: submittedLevelNotes,
    };

    if (!profile.locationId && !formData.locationId && changes.profile && !Object.hasOwn(changes.profile, "locationId")) {
      setError("Select the employee's initial work location before saving.");
      return;
    }

    try {
      setSaving(true);
      setError("");
      setSuccess("");

      const result = await apiRequest(
        `/api/employees/${encodeURIComponent(employeeNumber)}/edit-change-set`,
        { method: "PUT", body: JSON.stringify({ changes }) }
      );

      const [refreshedEmploymentLevel] = await Promise.all([
        loadProfile(),
        ...(jobChangePending ? [loadLifecycleHistory()] : []),
      ]);

      if (employmentLevelChangePending || refreshedEmploymentLevel?.effective?.levelNumber != null) {
        setEmploymentLevelForm((current) => ({
          ...current,
          levelNumber: String(refreshedEmploymentLevel?.effective?.levelNumber ?? result?.data?.employmentLevel?.effective?.levelNumber ?? current.levelNumber),
          useDesignationDefault: false,
          effectiveDate: new Date().toISOString().slice(0, 10),
          reason: "",
          notes: "",
        }));
      }
      if (jobChangePending) setJobChangeForm((current) => ({ ...current, effectiveDate: new Date().toISOString().slice(0, 10), reason: "", notes: "" }));

      setEditing(false);

      setSuccess(result.message || "Employee changes saved successfully.");

      setTimeout(() => {
        setSuccess("");
      }, 4000);
    } catch (err) {
      console.error(
        "Employee update error:",
        err
      );

      setError(
        err.message ||
          "CHRIS could not update this employee."
      );
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    setEditing(false);
    setActiveQuickAction("");

    setError("");
    setSuccess("");

    setFormData({
      name:
        profile.name,

      department:
        profile.department,

      designation:
        profile.designation,

      departmentId: profile.departmentId,
      designationId: profile.designationId,
      employmentType: profile.employmentType,

      locationId:
        profile.locationId || "",

      email:
        profile.email,

      phone:
        profile.phone,

      gender:
        normalizeGenderValue(profile.gender),

      status:
        profile.status,

      hireDate:
        toDateInput(
          profile.hireDate
        ),

      confirmationDate:
        toDateInput(
          profile.confirmationDate
        ),

      exitDate:
        toDateInput(
          profile.exitDate
        ),
    });
  };
  /*
  ============================================================
  OPEN EMPLOYEE MASTER-DATA EDIT FORM
  ============================================================

  Location rule:
  - if the employee has no current location, HR may make the
    initial/corrective location assignment from the active
    organization location catalogue;
  - if a location is already assigned, Edit Employee cannot
    change it. A genuine movement must use Transfer Employee.
  ============================================================
  */

  const openEditForm =
    async () => {
      if (!profile || !formData) return;
      clearRouteProfileAction();
      setActiveQuickAction("edit");
      setSuccess("");
      setError("");
      setTransferOpen(false);
      setPromotionOpen(false);
      setJobChangeOpen(false);
      setConfirmationOpen(false);
      setSuspensionOpen(false);
      setReactivationOpen(false);
      setDeactivationOpen(false);
      setFormData((current) => ({
        ...current,
        locationId: profile.locationId || "",
      }));
      setEditing(true);

      try {
        setSuccess("");
        setError("");

        setTransferOpen(false);
        setPromotionOpen(false);
        setJobChangeOpen(false);
        setConfirmationOpen(false);
        setSuspensionOpen(false);
        setReactivationOpen(false);
        setDeactivationOpen(false);

        setFormData(
          (current) => ({
            ...current,
            locationId:
              profile.locationId ||
              "",
          })
        );

        const [careerResult, typeResult, levelCatalogResult, employeeLevelResult] = await Promise.all([
          apiRequest("/api/employees/career/catalog").catch(() => ({ data: [], departments: [] })),
          apiRequest("/api/employees/employment-types/catalog").catch(() => ({ data: { employmentTypes: [] } })),
          apiRequest("/api/employees/career/employment-levels").catch(() => ({ data: [] })),
          apiRequest(`/api/employees/${encodeURIComponent(employeeNumber)}/employment-level`).catch(() => ({ data: null })),
        ]);
        const careerCatalog = Array.isArray(careerResult?.data)
          ? careerResult.data
          : [];
        const careerDepartments = Array.isArray(careerResult?.departments)
          ? careerResult.departments
          : [];
        const typeCatalog = Array.isArray(typeResult?.data?.employmentTypes)
          ? typeResult.data.employmentTypes
          : Array.isArray(typeResult?.data)
            ? typeResult.data
            : [];
        const levelCatalog = Array.isArray(levelCatalogResult?.data)
          ? levelCatalogResult.data
          : [];

        setEditCatalog(
          careerCatalog
            .filter((item) => item?.isActive !== false && item?.department?.id)
             .map((item) => ({
              ...item,
              name: safeDisplayValue(item.name),
              code: safeDisplayValue(item.code),
              department: item.department ? {
                ...item.department,
                name: safeDisplayValue(item.department.name),
                code: safeDisplayValue(item.department.code),
              } : item.department,
              eligibleDepartments: [
                item.department,
                ...(Array.isArray(item?.departmentEligibility)
                  ? item.departmentEligibility
                      .map((entry) => entry?.department)
                      .filter(Boolean)
                  : []),
              ]
                .filter(
                  (department) => department?.id
                )
                .map((department) => ({
                  ...department,
                  name: safeDisplayValue(department.name),
                  code: safeDisplayValue(department.code),
                }))
                .filter(
                (department, index, list) =>
                  department?.id &&
                  list.findIndex(
                    (candidate) => candidate?.id === department.id
                  ) === index
              ),
            }))
        );
        setEditDepartments(
          careerDepartments
            .filter((department) => department?.isActive !== false && department?.id)
            .map((department) => ({
              ...department,
              name: safeDisplayValue(department.name),
              code: safeDisplayValue(department.code),
            }))
        );
        setEmploymentTypes(
          typeCatalog
            .map((type) =>
              typeof type === "string"
                ? type
                : type?.value || type?.name || type?.code || ""
            )
            .filter(Boolean)
        );
        setEmploymentLevels(
          levelCatalog
            .filter((level) => level?.isActive !== false)
            .map((level) => ({
              ...level,
              name: safeDisplayValue(level.name),
              code: safeDisplayValue(level.code),
              levelNumber: Number(level.levelNumber),
            }))
            .filter((level) => Number.isFinite(level.levelNumber))
        );
        const rawEmploymentLevelState = employeeLevelResult?.data || null;
        const normalizeLevel = (level) => level ? {
          ...level,
          code: safeDisplayValue(level.code),
          name: safeDisplayValue(level.name),
          levelNumber: Number(level.levelNumber),
        } : null;
        const normalizedEmploymentLevelState = rawEmploymentLevelState ? {
          ...rawEmploymentLevelState,
          effective: normalizeLevel(rawEmploymentLevelState.effective),
          designationDefault: normalizeLevel(rawEmploymentLevelState.designationDefault),
        } : null;
        setEmploymentLevelState(normalizedEmploymentLevelState);
        setEmploymentLevelForm({
          levelNumber: String(employeeLevelResult.data?.effective?.levelNumber || ""),
          useDesignationDefault: false,
          effectiveDate: new Date().toISOString().slice(0, 10),
          reason: "",
          notes: "",
        });

        if (
          !profile.locationId
        ) {
          const result =
            await apiRequest(
              "/api/location-catalog"
            );

          const activeLocations =
            (result.data || [])
              .filter(
                (location) =>
                  location.isActive !==
                  false
              );

          setLocations(
            activeLocations.map((location) => ({
              ...location,
              name: safeDisplayValue(location?.name),
              code: safeDisplayValue(location?.code),
              city: safeDisplayValue(location?.city),
            }))
          );
        }

      } catch (err) {
        console.error(
          "Edit employee location catalogue load error:",
          err
        );

        console.warn("CHRIS opened Edit Employee with limited optional catalogue data.");
      }
    };


  /*
  ============================================================
  OPEN TRANSFER FORM
  ============================================================
  */

  const openTransferForm =
    async () => {
      try {
        setError("");
        setSuccess("");

        setConfirmationOpen(
          false
        );

        setSuspensionOpen(
          false
        );

        setReactivationOpen(
          false
        );

        setDeactivationOpen(
          false
        );

        setJobChangeOpen(
          false
        );

        setPromotionOpen(
          false
        );

        setEditing(false);

        const result =
          await apiRequest(
            "/api/location-catalog"
          );

        const activeLocations =
          (result.data || [])
            .filter(
              (location) =>
                location.isActive !==
                false
            );

        setLocations(
          activeLocations
        );

        setTransferForm({
          locationId: "",
          effectiveDate:
            new Date()
              .toISOString()
              .slice(0, 10),
          reason: "",
          notes: "",
        });

        setTransferOpen(
          true
        );
      } catch (err) {
        console.error(
          "Transfer location load error:",
          err
        );

        setError(
          err.message ||
            "CHRIS could not load organization locations."
        );
      }
    };


  /*
  ============================================================
  TRANSFER FORM CHANGE
  ============================================================
  */

  const handleTransferChange =
    (event) => {
      const {
        name,
        value,
      } = event.target;

      setTransferForm(
        (current) => ({
          ...current,
          [name]:
            value,
        })
      );
    };


  /*
  ============================================================
  CANCEL TRANSFER
  ============================================================
  */

  const cancelTransfer =
    () => {
      setTransferOpen(
        false
      );

      setTransferForm({
        locationId: "",
        effectiveDate:
          new Date()
            .toISOString()
            .slice(0, 10),
        reason: "",
        notes: "",
      });

      setError("");
      navigate(buildEmployeeProfileTarget(employeeNumber), { replace: true });
    };


  /*
  ============================================================
  PROCESS EMPLOYEE TRANSFER
  ============================================================
  */

  const handleTransfer =
    async (event) => {
      event.preventDefault();

      if (
        !transferForm.locationId
      ) {
        setError(
          "Select a destination location."
        );

        return;
      }

      if (
        transferForm.locationId ===
        profile.locationId
      ) {
        setError(
          "The employee is already assigned to the selected location."
        );

        return;
      }

      if (
        !transferForm.effectiveDate
      ) {
        setError(
          "Transfer effective date is required."
        );

        return;
      }

      try {
        setTransferSaving(
          true
        );

        setError("");
        setSuccess("");

        const result =
          await apiRequest(
            `/api/employees/${encodeURIComponent(
              employeeNumber
            )}/transfer`,
            {
              method:
                "PATCH",

              body:
                JSON.stringify({
                  locationId:
                    transferForm.locationId,

                  effectiveDate:
                    transferForm.effectiveDate,

                  reason:
                    transferForm.reason
                      .trim(),

                  notes:
                    transferForm.notes
                      .trim(),
                }),
            }
          );

        /*
        Refresh both current employee state and
        permanent Employment History.
        */

        await Promise.all([
          loadProfile(),
          loadLifecycleHistory(),
        ]);

        setTransferOpen(
          false
        );

        setTransferForm({
          locationId: "",
          effectiveDate:
            new Date()
              .toISOString()
              .slice(0, 10),
          reason: "",
          notes: "",
        });

        setSuccess(
          result.message ||
            "Employee transferred successfully."
        );

        setTimeout(() => {
          setSuccess("");
        }, 4000);
      } catch (err) {
        console.error(
          "Employee transfer error:",
          err
        );

        setError(
          err.message ||
            "CHRIS could not transfer this employee."
        );
      } finally {
        setTransferSaving(
          false
        );
      }
    };


    /*
  ============================================================
  OPEN EMPLOYEE JOB CHANGE FORM
  ============================================================
  */

  const openJobChangeForm =
    async () => {
      setActiveQuickAction("job-change");
      try {
        setError("");
        setSuccess("");

        /*
        Only one controlled HR transaction should be
        open at a time.
        */

        setEditing(false);

        setConfirmationOpen(
          false
        );

        setSuspensionOpen(
          false
        );

        setReactivationOpen(
          false
        );

        setDeactivationOpen(
          false
        );

        setTransferOpen(
          false
        );

        setPromotionOpen(
          false
        );

        setJobChangeOpen(
          true
        );

        setJobChangeCatalogLoading(
          true
        );

        setJobChangeCatalog(
          []
        );

        setJobChangeForm({
          departmentId: "",
          designationId: "",
          effectiveDate:
            new Date()
              .toISOString()
              .slice(0, 10),
          reason: "",
          notes: "",
        });

        /*
        Load the organization's current designation catalogue.

        Target departments are derived from active,
        department-mapped designations.
        */

        const result =
          await apiRequest(
            "/api/employees/career/catalog"
          );

        const catalog =
          (result.data || [])
            .filter(
              (designation) =>
                designation.isActive !==
                  false &&
                designation.department?.id
            );

        setJobChangeCatalog(
          catalog
        );

        /*
        Default the target department to the employee's
        current department where possible.

        The designation remains blank so HR must explicitly
        select the intended target role.
        */

        const currentDesignation =
          catalog.find(
            (designation) =>
              designation.name ===
                profile.designation &&
              designation.department
                ?.name ===
                profile.department
          );

        const currentDepartmentId =
          currentDesignation
            ?.department?.id ||
          catalog.find(
            (designation) =>
              designation.department
                ?.name ===
                profile.department
          )?.department?.id ||
          "";

        setJobChangeForm(
          (current) => ({
            ...current,
            departmentId:
              currentDepartmentId,
          })
        );
        return true;
      } catch (err) {
        console.error(
          "Job Change catalogue load error:",
          err
        );

        setJobChangeCatalog(
          []
        );
        setJobChangeOpen(false);

        setError(
          err.message ||
            "CHRIS could not load valid job-change positions."
        );
        return false;
      } finally {
        setJobChangeCatalogLoading(
          false
        );
      }
    };


  /*
  ============================================================
  JOB CHANGE FORM CHANGE
  ============================================================
  */

  const handleJobChangeChange =
    (event) => {
      const {
        name,
        value,
      } = event.target;

      setJobChangeForm(
        (current) => {
          /*
          Changing department invalidates the previously
          selected target designation.
          */

          if (
            name ===
            "departmentId"
          ) {
            return {
              ...current,
              departmentId:
                value,
              designationId:
                "",
            };
          }

          return {
            ...current,
            [name]:
              value,
          };
        }
      );
    };


  /*
  ============================================================
  CANCEL JOB CHANGE
  ============================================================
  */

  const cancelJobChange =
    () => {
      setJobChangeOpen(
        false
      );

      setJobChangeCatalog(
        []
      );

      setJobChangeForm({
        departmentId: "",
        designationId: "",
        effectiveDate:
          new Date()
            .toISOString()
            .slice(0, 10),
        reason: "",
        notes: "",
      });

      setError("");
    };


  /*
  ============================================================
  PROCESS CONTROLLED EMPLOYEE JOB CHANGE
  ============================================================
  */

  const handleJobChange =
    async (event) => {
      event.preventDefault();

      if (
        !jobChangeForm.departmentId
      ) {
        setError(
          "Select the target department."
        );

        return;
      }

      if (
        !jobChangeForm.designationId
      ) {
        setError(
          "Select the target designation."
        );

        return;
      }

      if (
        !jobChangeForm.effectiveDate
      ) {
        setError(
          "Job Change effective date is required."
        );

        return;
      }

      if (
        !jobChangeForm.reason
          .trim()
      ) {
        setError(
          "A reason is required for a Job Change."
        );

        return;
      }

      const selectedDesignation =
        jobChangeCatalog.find(
          (designation) =>
            designation.id ===
              jobChangeForm
                .designationId
        );

      if (!selectedDesignation) {
        setError(
          "The selected designation is no longer available."
        );

        return;
      }

      if (
        selectedDesignation
          .department?.id !==
        jobChangeForm.departmentId
      ) {
        setError(
          "The selected designation does not belong to the selected department."
        );

        return;
      }

      /*
      Prevent a no-change transaction in the UI.

      The backend independently enforces this rule.
      */

      if (
        selectedDesignation.name ===
          profile.designation &&
        selectedDesignation
          .department?.name ===
          profile.department
      ) {
        setError(
          "Select a different department or designation before recording a Job Change."
        );

        return;
      }

      try {
        setJobChangeSaving(
          true
        );

        setError("");
        setSuccess("");

        const result =
          await apiRequest(
            `/api/employees/${encodeURIComponent(
              employeeNumber
            )}/job-change`,
            {
              method:
                "PATCH",

              body:
                JSON.stringify({
                  departmentId:
                    jobChangeForm
                      .departmentId,

                  designationId:
                    jobChangeForm
                      .designationId,

                  effectiveDate:
                    jobChangeForm
                      .effectiveDate,

                  reason:
                    jobChangeForm
                      .reason
                      .trim(),

                  notes:
                    jobChangeForm
                      .notes
                      .trim(),
                }),
            }
          );

        /*
        Refresh the employee master record and permanent
        Employment History together.
        */

        await Promise.all([
          loadProfile(),
          loadLifecycleHistory(),
        ]);

        setJobChangeOpen(
          false
        );

        setJobChangeCatalog(
          []
        );

        setJobChangeForm({
          departmentId: "",
          designationId: "",
          effectiveDate:
            new Date()
              .toISOString()
              .slice(0, 10),
          reason: "",
          notes: "",
        });

        setSuccess(
          result.message ||
            "Employee Job Change recorded successfully."
        );

        setTimeout(() => {
          setSuccess("");
        }, 4000);
      } catch (err) {
        console.error(
          "Employee Job Change error:",
          err
        );

        setError(
          err.message ||
            "CHRIS could not process this Job Change."
        );
      } finally {
        setJobChangeSaving(
          false
        );
      }
    };

/*
  ============================================================
  OPEN CAREER PROMOTION FORM
  ============================================================

  Promotion options are calculated by the backend.

  The frontend does not determine career eligibility.
  ============================================================
  */

  const openPromotionForm =
    async () => {
      try {
        setError("");
        setSuccess("");

        /*
        Keep controlled HR transactions mutually exclusive.
        */

        setEditing(false);

        setConfirmationOpen(
          false
        );

        setSuspensionOpen(
          false
        );

        setReactivationOpen(
          false
        );

        setDeactivationOpen(
          false
        );

        setTransferOpen(
          false
        );

      setJobChangeOpen(
        false
      );

        setPromotionOpen(
          true
        );

        setPromotionOptionsLoading(
          true
        );

        setPromotionOptions([]);

        setPromotionCareer(
          null
        );

        setPromotionForm({
          designationId: "",

          effectiveDate:
            new Date()
              .toISOString()
              .slice(0, 10),

          reason: "",

          notes: "",
        });


        /*
        Load backend-calculated upward career positions.
        */

        const result =
          await apiRequest(
            `/api/employees/${encodeURIComponent(
              employeeNumber
            )}/promotion-options`
          );


        setPromotionOptions(
          result.data || []
        );

        setPromotionCareer(
          result.employee ||
          null
        );
      } catch (err) {
        console.error(
          "Promotion options load error:",
          err
        );

        setPromotionOptions([]);

        setPromotionCareer(
          null
        );

        setError(
          err.message ||
            "CHRIS could not load valid promotion positions."
        );
      } finally {
        setPromotionOptionsLoading(
          false
        );
      }
    };


  /*
  ============================================================
  PROMOTION FORM CHANGE
  ============================================================
  */

  const handlePromotionChange =
    (event) => {
      const {
        name,
        value,
      } = event.target;

      setPromotionForm(
        (current) => ({
          ...current,

          [name]:
            value,
        })
      );
    };


  /*
  ============================================================
  CANCEL PROMOTION
  ============================================================
  */

  const cancelPromotion =
    () => {
      setPromotionOpen(
        false
      );

      setPromotionOptions([]);

      setPromotionCareer(
        null
      );

      setPromotionForm({
        designationId: "",

        effectiveDate:
          new Date()
            .toISOString()
            .slice(0, 10),

        reason: "",

        notes: "",
      });

      setError("");
      navigate(buildEmployeeProfileTarget(employeeNumber), { replace: true });
    };


  /*
  ============================================================
  PROCESS CONTROLLED CAREER PROMOTION
  ============================================================
  */

  const handlePromotion =
    async (event) => {
      event.preventDefault();


      /*
      ----------------------------------------------------------
      DESIGNATION MUST COME FROM CHRIS PROMOTION OPTIONS
      ----------------------------------------------------------
      */

      if (
        !promotionForm.designationId
      ) {
        setError(
          "Select an eligible promotion designation."
        );

        return;
      }


      /*
      ----------------------------------------------------------
      CLIENT-SIDE VALIDATION

      Backend validates the selected position independently.
      ----------------------------------------------------------
      */

      const selectedDesignation =
        promotionOptions.find(
          (designation) =>
            designation.id ===
            promotionForm.designationId
        );

      if (!selectedDesignation) {
        setError(
          "The selected designation is not a valid promotion option."
        );

        return;
      }


      if (
        !promotionForm.effectiveDate
      ) {
        setError(
          "Promotion effective date is required."
        );

        return;
      }


      try {
        setPromotionSaving(
          true
        );

        setError("");
        setSuccess("");


        const result =
          await apiRequest(
            `/api/employees/${encodeURIComponent(
              employeeNumber
            )}/promote`,
            {
              method:
                "PATCH",

              body:
                JSON.stringify({
                  designationId:
                    promotionForm.designationId,

                  effectiveDate:
                    promotionForm.effectiveDate,

                  reason:
                    promotionForm.reason
                      .trim(),

                  notes:
                    promotionForm.notes
                      .trim(),
                }),
            }
          );


        /*
        Refresh employee master record and Employment History.
        */

        await Promise.all([
          loadProfile(),
          loadLifecycleHistory(),
        ]);


        setPromotionOpen(
          false
        );

        setPromotionOptions([]);

        setPromotionCareer(
          null
        );

        setPromotionForm({
          designationId: "",

          effectiveDate:
            new Date()
              .toISOString()
              .slice(0, 10),

          reason: "",

          notes: "",
        });


        setSuccess(
          result.message ||
            "Employee promotion recorded successfully."
        );


        setTimeout(() => {
          setSuccess("");
        }, 4000);
      } catch (err) {
        console.error(
          "Employee career promotion error:",
          err
        );

        setError(
          err.message ||
            "CHRIS could not process this employee promotion."
        );
      } finally {
        setPromotionSaving(
          false
        );
      }
    };
  /*
  ============================================================
  OPEN EMPLOYMENT CONFIRMATION
  ============================================================
  */

  const openConfirmationForm =
    () => {
      if (getStoredOrganization()?.slug === "zermatt-liquor-limited") {
        navigate(`/employees/probation-reviews?employee=${encodeURIComponent(employeeNumber)}`);
        return;
      }
      setActiveQuickAction("confirm");
      clearRouteProfileAction();
      setError("");
      setSuccess("");

      setTransferOpen(false);
      setJobChangeOpen(false);
      setPromotionOpen(false);
      setSuspensionOpen(false);
      setReactivationOpen(false);
      setDeactivationOpen(false);
      setEditing(false);

      setConfirmationForm({
        effectiveDate:
          new Date()
            .toISOString()
            .slice(0, 10),

        reason:
          "Employment confirmed",

        notes: "",
      });

      setConfirmationOpen(true);
    };


  /*
  ============================================================
  CONFIRMATION FORM CHANGE
  ============================================================
  */

  const handleConfirmationChange =
    (event) => {
      const {
        name,
        value,
      } = event.target;

      setConfirmationForm(
        (current) => ({
          ...current,

          [name]:
            value,
        })
      );
    };


  /*
  ============================================================
  CANCEL EMPLOYMENT CONFIRMATION
  ============================================================
  */

  const cancelConfirmation =
    () => {
      setConfirmationOpen(false);

      setConfirmationForm({
        effectiveDate:
          new Date()
            .toISOString()
            .slice(0, 10),

        reason:
          "Employment confirmed",

        notes: "",
      });

      setError("");
    };


  /*
  ============================================================
  PROCESS EMPLOYMENT CONFIRMATION
  ============================================================
  */

  const handleConfirmation =
    async (event) => {
      event.preventDefault();

      if (
        !confirmationForm.effectiveDate
      ) {
        setError(
          "Confirmation effective date is required."
        );

        return;
      }

      try {
        setConfirmationSaving(true);

        setError("");
        setSuccess("");

        const result =
          await apiRequest(
            `/api/employees/${encodeURIComponent(
              employeeNumber
            )}/confirm`,
            {
              method:
                "PATCH",

              body:
                JSON.stringify({
                  effectiveDate:
                    confirmationForm.effectiveDate,

                  reason:
                    confirmationForm.reason
                      .trim(),

                  notes:
                    confirmationForm.notes
                      .trim(),
                }),
            }
          );

        /*
        Refresh both the current employee record and
        permanent Employment History.
        */

        await Promise.all([
          loadProfile(),
          loadLifecycleHistory(),
        ]);

        setConfirmationOpen(false);

        setConfirmationForm({
          effectiveDate:
            new Date()
              .toISOString()
              .slice(0, 10),

          reason:
            "Employment confirmed",

          notes: "",
        });

        setSuccess(
          result.message ||
            "Employment confirmed successfully."
        );

        setTimeout(() => {
          setSuccess("");
        }, 4000);
      } catch (err) {
        console.error(
          "Employee confirmation error:",
          err
        );

        setError(
          err.message ||
            "CHRIS could not confirm this employee."
        );
      } finally {
        setConfirmationSaving(false);
      }
    };

  /*
  ============================================================
  OPEN EMPLOYEE SUSPENSION FORM
  ============================================================
  */

  const openSuspensionForm =
    () => {
      setActiveQuickAction("suspend");
      clearRouteProfileAction();
      setError("");
      setSuccess("");

      /*
      Keep controlled employee transactions mutually exclusive.
      */

      setEditing(false);

      setConfirmationOpen(
        false
      );

      setTransferOpen(
        false
      );

      setJobChangeOpen(
        false
      );

      setPromotionOpen(
        false
      );

      setReactivationOpen(
        false
      );

      setDeactivationOpen(
        false
      );

      setSuspensionForm({
        effectiveDate:
          new Date()
            .toISOString()
            .slice(0, 10),

        suspensionEndDate: "",

        reason: "",

        notes: "",
      });

      setSuspensionOpen(
        true
      );
    };


  /*
  ============================================================
  SUSPENSION FORM CHANGE
  ============================================================
  */

  const handleSuspensionChange =
    (event) => {
      const {
        name,
        value,
      } = event.target;

      setSuspensionForm(
        (current) => ({
          ...current,

          [name]:
            value,
        })
      );
    };


  /*
  ============================================================
  CANCEL EMPLOYEE SUSPENSION
  ============================================================
  */

  const cancelSuspension =
    () => {
      setSuspensionOpen(
        false
      );

      setSuspensionForm({
        effectiveDate:
          new Date()
            .toISOString()
            .slice(0, 10),

        suspensionEndDate: "",

        reason: "",

        notes: "",
      });

      setError("");
    };


  /*
  ============================================================
  PROCESS EMPLOYEE SUSPENSION
  ============================================================
  */

  const handleSuspension =
    async (event) => {
      event.preventDefault();


      /*
      ----------------------------------------------------------
      CLIENT-SIDE ELIGIBILITY CHECK

      Backend independently validates suspension eligibility.
      ----------------------------------------------------------
      */

      if (
        [
          "Resigned",
          "Terminated",
          "Retired",
          "Suspended",
          "Inactive",
        ].includes(
          profile.status
        )
      ) {
        setError(
          "This employee is not eligible for suspension in the current employment status."
        );

        return;
      }

            /*
      ----------------------------------------------------------
      REQUIRED EFFECTIVE DATE
      ----------------------------------------------------------
      */

      if (
        !suspensionForm.effectiveDate
      ) {
        setError(
          "Suspension effective date is required."
        );

        return;
      }


      /*
      ----------------------------------------------------------
      REQUIRED SUSPENSION END DATE
      ----------------------------------------------------------
      */

      if (
        !suspensionForm.suspensionEndDate
      ) {
        setError(
          "Suspension end date is required."
        );

        return;
      }


      /*
      ----------------------------------------------------------
      SUSPENSION PERIOD VALIDATION
      ----------------------------------------------------------
      */

      if (
        new Date(
          suspensionForm.suspensionEndDate
        ) <
        new Date(
          suspensionForm.effectiveDate
        )
      ) {
        setError(
          "Suspension end date cannot be earlier than the effective date."
        );

        return;
      }


      /*
      ----------------------------------------------------------
      REQUIRED REASON
      ----------------------------------------------------------
      */

      if (
        !suspensionForm.reason
          .trim()
      ) {
        setError(
          "A reason is required to suspend an employee."
        );

        return;
      }


      try {
        setSuspensionSaving(
          true
        );

        setError("");
        setSuccess("");


        const result =
          await apiRequest(
            `/api/employees/${encodeURIComponent(
              employeeNumber
            )}/suspend`,
            {
              method:
                "PATCH",

              body:
                JSON.stringify({
                  effectiveDate:
                    suspensionForm.effectiveDate,

                  suspensionEndDate:
                    suspensionForm.suspensionEndDate,

                  reason:
                    suspensionForm.reason
                      .trim(),

                  notes:
                    suspensionForm.notes
                      .trim(),
                }),
            }
          );


        /*
        Refresh both the employee master record and
        permanent Employment History.
        */

        await Promise.all([
          loadProfile(),
          loadLifecycleHistory(),
        ]);


        setSuspensionOpen(
          false
        );

        setSuspensionForm({
          effectiveDate:
            new Date()
              .toISOString()
              .slice(0, 10),

          suspensionEndDate: "",

          reason: "",

          notes: "",
        });


        setSuccess(
          result.message ||
            "Employee suspended successfully."
        );


        setTimeout(() => {
          setSuccess("");
        }, 4000);
      } catch (err) {
        console.error(
          "Employee suspension error:",
          err
        );

        setError(
          err.message ||
            "CHRIS could not suspend this employee."
        );
      } finally {
        setSuspensionSaving(
          false
        );
      }
    };


  /*
  ============================================================
  OPEN EMPLOYEE REACTIVATION FORM
  ============================================================
  */

  const openReactivationForm =
    () => {
      setActiveQuickAction("reactivate");
      clearRouteProfileAction();
      setError("");
      setSuccess("");

      /*
      Keep controlled employee transactions mutually exclusive.
      */

      setEditing(false);

      setConfirmationOpen(
        false
      );

      setSuspensionOpen(
        false
      );

      setTransferOpen(
        false
      );

      setJobChangeOpen(
        false
      );

      setPromotionOpen(
        false
      );

      setReactivationForm({
        effectiveDate:
          new Date()
            .toISOString()
            .slice(0, 10),

        reason: "",

        notes: "",
      });

      setReactivationOpen(
        true
      );
    };


  /*
  ============================================================
  REACTIVATION FORM CHANGE
  ============================================================
  */

  const handleReactivationChange =
    (event) => {
      const {
        name,
        value,
      } = event.target;

      setReactivationForm(
        (current) => ({
          ...current,

          [name]:
            value,
        })
      );
    };


  /*
  ============================================================
  CANCEL EMPLOYEE REACTIVATION
  ============================================================
  */

  const cancelReactivation =
    () => {
      setReactivationOpen(
        false
      );

      setDeactivationOpen(
        false
      );

      setReactivationForm({
        effectiveDate:
          new Date()
            .toISOString()
            .slice(0, 10),

        reason: "",

        notes: "",
      });

      setError("");
    };


  /*
  ============================================================
  PROCESS EMPLOYEE REACTIVATION
  ============================================================
  */

  const handleReactivation =
    async (event) => {
      event.preventDefault();


      /*
      ----------------------------------------------------------
      CLIENT-SIDE ELIGIBILITY CHECK

      The backend independently enforces the same rule.
      ----------------------------------------------------------
      */

      if (
        ![
          "Suspended",
          "Inactive",
        ].includes(
          profile.status
        )
      ) {
        setError(
          "Only a suspended or inactive employee can be reactivated."
        );

        return;
      }


      if (
        !reactivationForm.effectiveDate
      ) {
        setError(
          "Reactivation effective date is required."
        );

        return;
      }


      if (
        !reactivationForm.reason
          .trim()
      ) {
        setError(
          "A reason is required to reactivate an employee."
        );

        return;
      }


      try {
        setReactivationSaving(
          true
        );

        setError("");
        setSuccess("");


        const result =
          await apiRequest(
            `/api/employees/${encodeURIComponent(
              employeeNumber
            )}/reactivate`,
            {
              method:
                "PATCH",

              body:
                JSON.stringify({
                  effectiveDate:
                    reactivationForm.effectiveDate,

                  reason:
                    reactivationForm.reason
                      .trim(),

                  notes:
                    reactivationForm.notes
                      .trim(),
                }),
            }
          );


        /*
        Refresh employee master record and permanent
        Employment History together.
        */

        await Promise.all([
          loadProfile(),
          loadLifecycleHistory(),
        ]);


        setReactivationOpen(
          false
        );

        setDeactivationOpen(
          false
        );

        setReactivationForm({
          effectiveDate:
            new Date()
              .toISOString()
              .slice(0, 10),

          reason: "",

          notes: "",
        });


        setSuccess(
          result.message ||
            "Employee reactivated successfully."
        );


        setTimeout(() => {
          setSuccess("");
        }, 4000);
      } catch (err) {
        console.error(
          "Employee reactivation error:",
          err
        );

        setError(
          err.message ||
            "CHRIS could not reactivate this employee."
        );
      } finally {
        setReactivationSaving(
          false
        );
      }
    };


  /*
  ============================================================
  OPEN EMPLOYEE DEACTIVATION FORM
  ============================================================
  */

  const openDeactivationForm =
    () => {
      setActiveQuickAction("deactivate");
      clearRouteProfileAction();
      setError("");
      setSuccess("");

      setEditing(false);
      setConfirmationOpen(false);
      setSuspensionOpen(false);
      setReactivationOpen(false);
      setTransferOpen(false);
      setJobChangeOpen(false);
      setPromotionOpen(false);

      setDeactivationForm({
        effectiveDate:
          new Date()
            .toISOString()
            .slice(0, 10),
        reason: "",
        notes: "",
      });

      setDeactivationOpen(true);
    };


  const handleDeactivationChange =
    (event) => {
      const {
        name,
        value,
      } = event.target;

      setDeactivationForm(
        (current) => ({
          ...current,
          [name]: value,
        })
      );
    };


  const cancelDeactivation =
    () => {
      setDeactivationOpen(false);

      setDeactivationForm({
        effectiveDate:
          new Date()
            .toISOString()
            .slice(0, 10),
        reason: "",
        notes: "",
      });

      setError("");
    };


  /*
  ============================================================
  PROCESS CONTROLLED EMPLOYEE DEACTIVATION
  ============================================================
  */

  const handleDeactivation =
    async (event) => {
      event.preventDefault();

      if (
        [
          "Resigned",
          "Terminated",
          "Retired",
          "Suspended",
          "Inactive",
        ].includes(profile.status)
      ) {
        setError(
          "This employee is not eligible for deactivation in the current employment status."
        );
        return;
      }

      if (!deactivationForm.effectiveDate) {
        setError(
          "Deactivation effective date is required."
        );
        return;
      }

      if (!deactivationForm.reason.trim()) {
        setError(
          "A reason is required to deactivate an employee."
        );
        return;
      }

      try {
        setDeactivationSaving(true);
        setError("");
        setSuccess("");

        const result =
          await apiRequest(
            `/api/employees/${encodeURIComponent(
              employeeNumber
            )}/deactivate`,
            {
              method: "PATCH",
              body: JSON.stringify({
                effectiveDate:
                  deactivationForm.effectiveDate,
                reason:
                  deactivationForm.reason.trim(),
                notes:
                  deactivationForm.notes.trim(),
              }),
            }
          );

        await Promise.all([
          loadProfile(),
          loadLifecycleHistory(),
        ]);

        setDeactivationOpen(false);
        setDeactivationForm({
          effectiveDate:
            new Date()
              .toISOString()
              .slice(0, 10),
          reason: "",
          notes: "",
        });

        setSuccess(
          result.message ||
            "Employee deactivated successfully."
        );

        setTimeout(() => {
          setSuccess("");
        }, 4000);
      } catch (err) {
        console.error(
          "Employee deactivation error:",
          err
        );

        setError(
          err.message ||
            "CHRIS could not deactivate this employee."
        );
      } finally {
        setDeactivationSaving(false);
      }
    };


  /*
  ============================================================
  OPEN CONTROLLED ACTION REQUESTED FROM EMPLOYEE DIRECTORY
  ============================================================

  Employee Directory routes controlled lifecycle transactions
  to Employee Profile so HR completes the authoritative form
  before CHRIS submits the transaction.
  ============================================================
  */

  useEffect(() => {
    if (!profile) {
      return;
    }

    const requestedAction = requestedProfileAction;
    const actionKey = `${employeeNumber}:${requestedAction || "profile"}`;

    if (handledProfileAction.current === actionKey) {
      return;
    }

    handledProfileAction.current = actionKey;

    if (
      requestedAction ===
        "suspend" &&
      ![
        "Resigned",
        "Terminated",
        "Retired",
        "Suspended",
        "Inactive",
      ].includes(
        profile.status
      )
    ) {
      openSuspensionForm();
    }

    if (
      requestedAction ===
        "deactivate" &&
      ![
        "Resigned",
        "Terminated",
        "Retired",
        "Suspended",
        "Inactive",
      ].includes(
        profile.status
      )
    ) {
      openDeactivationForm();
    }

    if (
      requestedAction ===
        "reactivate" &&
      [
        "Suspended",
        "Inactive",
      ].includes(
        profile.status
      )
    ) {
      openReactivationForm();
    }

    if (requestedAction === "transfer") {
      openTransferForm();
    }

    if (requestedAction === "promotion") {
      openPromotionForm();
    }

  }, [
    profile?.status,
    employeeNumber,
    requestedProfileAction,
  ]);


  useEffect(() => {
    if (requestedProfileAction === "leave" && leaveProfileRef.current) {
      const frame = window.requestAnimationFrame(() => {
        leaveProfileRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "center",
          inline: "nearest",
        });
      });
      return () => window.cancelAnimationFrame(frame);
    }

    const target =
      requestedProfileAction === "promotion" && promotionOpen
        ? promotionWorkflowRef.current
        : requestedProfileAction === "transfer" && transferOpen
          ? transferWorkflowRef.current
          : null;

    if (!target) {
      return undefined;
    }

    const frame = window.requestAnimationFrame(() => {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [requestedProfileAction, promotionOpen, transferOpen, leaveProfileOpen]);
  if (loading) {
    return (
      <div
        style={
          loadingStyle
        }
      >
        Loading employee profile...
      </div>
    );
  }

  if (
    error &&
    !profile
  ) {
    return (
      <div
        style={pageStyle}
      >
        <button
          type="button"
          onClick={goBackFromProfile}
          style={
            backButtonStyle
          }
        >
          {"<-"} Back
        </button>

        <ErrorMessage
          message={
            error
          }
        />
      </div>
    );
  }

  const initials =
    profile.name
      .split(" ")
      .map((name) =>
        name.charAt(0)
      )
      .join("")
      .slice(0, 2)
      .toUpperCase();

  return (
    <div
      style={
        pageStyle
      }
    >
      {success && (
        <div
          style={
            successStyle
          }
        >
          {success}
        </div>
      )}

      {error && (
        <ErrorMessage
          message={
            error
          }
        />
      )}

      <div
        style={
          headerCardStyle
        }
      >
        <div
          style={
            profileIdentityStyle
          }
        >
          <div
            style={
              avatarStyle
            }
          >
            {initials}
          </div>

          <div>
            <p
              style={
                eyebrowStyle
              }
            >
              Employee Profile
            </p>

            <h1
              style={
                nameStyle
              }
            >
              {profile.name}
            </h1>

            <p
              style={
                subtitleStyle
              }
            >
              {profile.designation}
              {" - "}
              {profile.department}
            </p>

            <p
              style={
                employeeNumberStyle
              }
            >
              {profile.id}
            </p>
            <p style={employeeNumberStyle}>
              Employment Level: {profile.employmentLevel}
            </p>
          </div>
        </div>

        <EmployeeStatusBadge
          status={
            profile.status
          }
        />
        {profile.activeLeave && (
          <div style={{color:"var(--chris-text-secondary)",fontSize:13,textAlign:"right"}}>
            <strong style={{color:"var(--chris-warning)"}}>On Leave</strong>
            <div>Leave period: {new Date(profile.activeLeave.commencementDate).toLocaleDateString()} - {new Date(profile.activeLeave.endDate).toLocaleDateString()}</div>
          </div>
        )}
      </div>

      {editing ? (
        <form
          onSubmit={
            handleSave
          }
          style={
            editCardStyle
          }
        >
          <div
            style={
              editHeaderStyle
            }
          >
            <div>
              <h2
                style={
                  editTitleStyle
                }
              >
                Edit Employee
              </h2>

              <p
                style={
                  editSubtitleStyle
                }
              >
                Update the employee record and save changes to CHRIS.
              </p>
            </div>

            <div
              style={
                buttonGroupStyle
              }
            >
              <button
                type="button"
                onClick={
                  handleCancel
                }
                disabled={
                  saving
                }
                style={
                  cancelButtonStyle
                }
              >
                Cancel
              </button>

              <button
                type="submit"
                disabled={saving}
                style={{
                  ...saveButtonStyle,
                  opacity:
                    saving
                      ? 0.7
                      : 1,
                }}
              >
                {saving ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </div>

          <div
            style={
              formGridStyle
            }
          >
            <FormField
              label="Full Name"
              name="name"
              value={
                formData.name
              }
              onChange={
                handleChange
              }
              required
              disabled={
                saving
              }
            />

            <FormField
              label="Email Address"
              name="email"
              type="email"
              value={
                formData.email
              }
              onChange={
                handleChange
              }
              required
              disabled={
                saving
              }
            />

            <FormField
              label="Phone Number"
              name="phone"
              value={
                formData.phone
              }
              onChange={
                handleChange
              }
              required
              disabled={
                saving
              }
            />
            <div>
              <label style={labelStyle}>
                Gender
              </label>

              <select
                name="gender"
                value={formData.gender || "UNSPECIFIED"}
                onChange={handleChange}
                disabled={saving}
                style={fieldStyle}
              >
                <option value="MALE">Male</option>
                <option value="FEMALE">Female</option>
                <option value="OTHER">Other</option>
                <option value="UNSPECIFIED">
                  Prefer not to specify
                </option>
              </select>
            </div>


            <div>
              <label style={labelStyle}>Department *</label>
              <select name="departmentId" value={formData.departmentId || ""} onChange={handleChange} required disabled={saving} style={fieldStyle}>
                <option value="">Select department</option>
                {safeSortByDisplayName(
                  editDepartments.length
                    ? editDepartments
                    : Array.from(new Map(
                        editCatalog.flatMap((item) => item.eligibleDepartments || [item.department])
                          .filter((department) => department?.id)
                          .map((department) => [department.id, department])
                      ).values())
                ).map((department) => <option key={department.id} value={department.id}>{safeDisplayValue(department.name)}{safeDisplayValue(department.code) ? " (" + safeDisplayValue(department.code) + ")" : ""}</option>)}
              </select>
            </div>

            <div>
              <label style={labelStyle}>Designation *</label>
              <select name="designationId" value={formData.designationId || ""} onChange={handleChange} required disabled={saving || !formData.departmentId} style={fieldStyle}>
                <option value="">Select designation</option>
                {safeSortByDisplayName(editCatalog.filter((item) => (item.eligibleDepartments || [item.department]).some((department) => department?.id === formData.departmentId)))
                  .map((designation) => <option key={designation.id} value={designation.id}>{safeDisplayValue(designation.name)}</option>)}
              </select>
              <p style={promotionFieldHintStyle}>A Job Change date and reason are required only when Department or Designation changes. The change is recorded in Employment History when you save.</p>
            </div>

            {jobChangePending && (
              <div style={{ gridColumn: "1 / -1", ...promotionOptionsMessageStyle }}>
                <strong>Job Change</strong>
                <p style={promotionFieldHintStyle}>Required only because Department or Designation changed.</p>
                <div style={promotionGridStyle}>
                  <div>
                    <label htmlFor="jobChangeEffectiveDate" style={labelStyle}>Job Change Effective Date *</label>
                    <input type="date" id="jobChangeEffectiveDate" name="jobChangeEffectiveDate" defaultValue={jobChangeForm.effectiveDate} required disabled={saving} style={fieldStyle} />
                  </div>
                  <div>
                    <label htmlFor="jobChangeReason" style={labelStyle}>Job Change Reason *</label>
                    <input type="text" id="jobChangeReason" name="jobChangeReason" defaultValue={jobChangeForm.reason} required disabled={saving} style={fieldStyle} />
                  </div>
                  <div style={{ gridColumn: "1 / -1" }}>
                    <label htmlFor="jobChangeNotes" style={labelStyle}>Job Change Notes</label>
                    <textarea id="jobChangeNotes" name="jobChangeNotes" defaultValue={jobChangeForm.notes} disabled={saving} rows={3} style={promotionTextareaStyle} />
                  </div>
                </div>
              </div>
            )}

            <div>
              <label style={labelStyle}>Employment Type</label>
              <select name="employmentType" value={formData.employmentType || ""} onChange={handleChange} disabled={saving} style={fieldStyle}>
                <option value="">Select employment type</option>
                {employmentTypes.map((type) => <option key={String(type)} value={String(type)}>{String(type)}</option>)}
              </select>
              {employmentTypeChangePending && (
                <>
                  <label htmlFor="employmentTypeReason" style={labelStyle}>Employment Type Change Reason *</label>
                  <input id="employmentTypeReason" name="employmentTypeReason" aria-label="Reason for Employment Type change" placeholder="Reason for Employment Type change" required style={fieldStyle} disabled={saving} />
                </>
              )}
            </div>

            <div>
              <label style={labelStyle}>Employment Level</label>
              <select
                id="employmentLevel"
                name="employmentLevel"
                value={employmentLevelForm.useDesignationDefault ? "DEFAULT" : employmentLevelForm.levelNumber}
                onChange={(event) => {
                  const value = event.target.value;
                  setEmploymentLevelForm((current) => ({
                    ...current,
                    useDesignationDefault: value === "DEFAULT",
                    levelNumber: value === "DEFAULT" ? "" : value,
                  }));
                }}
                disabled={saving}
                style={fieldStyle}
              >
                <option value="">Select employment level</option>
                {employmentLevelState?.currentOverride && (
                  <option value="DEFAULT">
                    Use designation default — {safeDisplayValue(employmentLevelState?.designationDefault?.code)} {safeDisplayValue(employmentLevelState?.designationDefault?.name)}
                  </option>
                )}
                {employmentLevels
                  .slice()
                  .sort((a, b) => Number(b.levelNumber) - Number(a.levelNumber))
                  .map((level) => (
                    <option key={level.levelNumber} value={String(level.levelNumber)}>
                      {safeDisplayValue(level.code) || `L${safeDisplayValue(level.levelNumber)}`} — {safeDisplayValue(level.name)}
                    </option>
                  ))}
              </select>
              <p style={promotionFieldHintStyle}>
                Current: {employmentLevelState?.effective ? [safeDisplayValue(employmentLevelState.effective.code) || `L${safeDisplayValue(employmentLevelState.effective.levelNumber)}`, safeDisplayValue(employmentLevelState.effective.name)].filter(Boolean).join(" — ") : safeDisplayValue(profile.employmentLevel)}
                {employmentLevelState?.effective?.source === "EMPLOYEE_OVERRIDE" ? " · employee override" : " · designation default"}
              </p>
              {employmentLevelChangePending && (
                <div style={{ marginTop: "12px", ...promotionOptionsMessageStyle }}>
                  <strong>Employment Level Change</strong>
                  <p style={promotionFieldHintStyle}>Required only when the selected Employment Level differs from the current employee-specific level.</p>
                  <label htmlFor="employmentLevelEffectiveDate" style={labelStyle}>Employment Level Effective Date *</label>
                  <input type="date" id="employmentLevelEffectiveDate" name="employmentLevelEffectiveDate" aria-label="Employment Level effective date" defaultValue={employmentLevelForm.effectiveDate} max={new Date().toISOString().slice(0, 10)} style={fieldStyle} disabled={saving} required />
                  <label htmlFor="employmentLevelReason" style={labelStyle}>Employment Level Change Reason *</label>
                  <input aria-label="Reason for Employment Level change" id="employmentLevelReason" name="employmentLevelReason" placeholder="Reason for Employment Level change" defaultValue={employmentLevelForm.reason} style={fieldStyle} disabled={saving} required />
                </div>
              )}
            </div>

            <div>
              <label
                style={
                  labelStyle
                }
              >
                Work Location / Branch
              </label>

              {profile.locationId ? (
                <>
                  <input
                    type="text"
                    id="employee-work-location"
                    name="workLocation"
                    value={`${profile.locationName}${
                      profile.locationCode
                        ? ` (${profile.locationCode})`
                        : ""
                    }`}
                    readOnly
                    disabled
                    style={{
                      ...fieldStyle,
                      background:
                        "rgba(255,255,255,.035)",
                      color:
                        "var(--chris-text-muted)",
                      cursor:
                        "not-allowed",
                    }}
                  />

                  <p
                    style={{
                      margin:
                        "7px 0 0",
                      color:
                        "var(--chris-text-secondary)",
                      fontSize:
                        "12px",
                      lineHeight:
                        "1.45",
                    }}
                  >
                    Work location is already established. Use
                    Transfer Employee for any movement to another
                    location.
                  </p>
                </>
              ) : (
                <>
                  <select
                    name="locationId"
                    value={
                      formData.locationId ||
                      ""
                    }
                    onChange={
                      handleChange
                    }
                    disabled={
                      saving
                    }
                    style={
                      fieldStyle
                    }
                  >
                    <option value="">
                      Select work location / branch
                    </option>

                    {locations.map(
                      (location) => (
                        <option
                          key={
                            location.id
                          }
                          value={
                            location.id
                          }
                        >
                          {safeDisplayValue(location?.name)}
                          {safeDisplayValue(location?.code)
                            ? ` (${safeDisplayValue(location?.code)})`
                            : ""}
                          {safeDisplayValue(location?.city)
                            ? ` - ${safeDisplayValue(location?.city)}`
                            : ""}
                        </option>
                      )
                    )}
                  </select>

                  <p
                    style={{
                      margin:
                        "7px 0 0",
                      color:
                        "#B45309",
                      fontSize:
                        "12px",
                      lineHeight:
                        "1.45",
                    }}
                  >
                    Initial assignment only. After a location is
                    established, future changes must use Transfer
                    Employee.
                  </p>
                </>
              )}
            </div>

            <div>
              <label
                style={
                  labelStyle
                }
              >
                Employment Status
              </label>

              <select
                name="status"
                value={
                  formData.status
                }
                onChange={
                  handleChange
                }
                style={
                  fieldStyle
                }
                disabled={
                  saving
                }
              >
                <option value="Active">
                  Active
                </option>

                <option value="Probation">
                  Probation
                </option>

                <option value="Leave">
                  Leave
                </option>

                <option value="Suspended">
                  Suspended
                </option>

                <option value="Resigned">
                  Resigned
                </option>

                <option value="Terminated">
                  Terminated
                </option>

                <option value="Retired">
                  Retired
                </option>

                <option value="Inactive">
                  Inactive
                </option>
              </select>
            </div>

            <FormField
              label="Hire Date"
              name="hireDate"
              type="date"
              value={
                formData.hireDate
              }
              onChange={
                handleChange
              }
              disabled={
                saving
              }
            />

            <FormField
              label="Confirmation Date"
              name="confirmationDate"
              type="date"
              value={
                formData.confirmationDate
              }
              onChange={
                handleChange
              }
              disabled={
                saving
              }
            />

            <FormField
              label="Exit Date"
              name="exitDate"
              type="date"
              value={
                formData.exitDate
              }
              onChange={
                handleChange
              }
              disabled={
                saving
              }
            />
          </div>
        </form>
      ) : (
        <div
          style={
            cardsGridStyle
          }
        >
          <InformationCard
            title="Employee Information"
          >
            <InfoRow
              label="Full Name"
              value={
                profile.name
              }
            />

            <InfoRow
              label="Employee ID"
              value={
                profile.id
              }
            />

            <InfoRow
              label="Department"
              value={
                profile.department
              }
            />

            <InfoRow
              label="Designation"
              value={
                profile.designation
              }
            />
            <InfoRow
              label="Employment Level"
              value={profile.employmentLevel}
            />
            <InfoRow
              label="Employment Level Source"
              value={profile.employmentLevelSource === "EMPLOYEE_OVERRIDE" ? "Employee Override" : "Designation Default"}
            />
            <InfoRow
              label="Gender"
              value={profile.gender}
            />


            <InfoRow
              label="Employment Status"
              value={
                profile.status
              }
            />
          </InformationCard>

          <InformationCard
            title="Contact Information"
          >
            <InfoRow
              label="Email"
              value={
                profile.email
              }
            />

            <InfoRow
              label="Phone"
              value={
                profile.phone
              }
            />
          </InformationCard>

          <InformationCard
            title="Employment"
          >
            <InfoRow
              label="Hire Date"
              value={
                formatDate(
                  profile.hireDate
                )
              }
            />

            <InfoRow
              label="Confirmation Date"
              value={
                formatDate(
                  profile.confirmationDate
                )
              }
            />
            <InfoRow
              label="Current Location"
              value={
                profile.locationName
              }
            />
<InfoRow
              label="Exit Date"
              value={
                formatDate(
                  profile.exitDate
                )
              }
            />
          </InformationCard>

          <InformationCard title="Line Manager">
            <InfoRow
              label="Current Manager"
              value={
                profile.lineManagerAssignments?.[0]
                  ? [
                      profile.lineManagerAssignments[0].manager?.firstName,
                      profile.lineManagerAssignments[0].manager?.middleName,
                      profile.lineManagerAssignments[0].manager?.lastName,
                    ].filter(Boolean).join(" ")
                  : "Not assigned"
              }
            />
            <InfoRow label="Employee Number" value={profile.lineManagerAssignments?.[0]?.manager?.employeeNumber || "-"} />
            <InfoRow label="Designation" value={profile.lineManagerAssignments?.[0]?.manager?.designation?.name || "-"} />
            <InfoRow label="Department" value={profile.lineManagerAssignments?.[0]?.manager?.department?.name || "-"} />
            <InfoRow label="Effective From" value={formatDate(profile.lineManagerAssignments?.[0]?.effectiveFrom)} />
          </InformationCard>

          <InformationCard
            title="Quick Actions"
          >
            <div
              style={
                actionsGridStyle
              }
            >
              <button
                type="button"
                onClick={
                  openEditForm
                }
                aria-pressed={activeQuickAction === "edit" || editing}
                style={getQuickActionButtonStyle(activeQuickAction === "edit" || editing)}
              >
                Edit Employee
              </button>
              {profile.status ===
                "Probation" && (
                <button
                  type="button"
                  onClick={
                    openConfirmationForm
                  }
                  aria-pressed={activeQuickAction === "confirm" || confirmationOpen}
                  style={getQuickActionButtonStyle(activeQuickAction === "confirm" || confirmationOpen)}
                >
                  {getStoredOrganization()?.slug === "zermatt-liquor-limited" ? "Review for Confirmation" : "Confirm Employment"}
                </button>
              )}
              {![
                "Resigned",
                "Terminated",
                "Retired",
                "Suspended",
                "Inactive",
              ].includes(
                profile.status
              ) && (
                <button
                  type="button"
                  onClick={
                    openSuspensionForm
                  }
                  aria-pressed={activeQuickAction === "suspend" || suspensionOpen}
                  style={getQuickActionButtonStyle(activeQuickAction === "suspend" || suspensionOpen)}
                >
                  Suspend Employee
                </button>
              )}

              {![
                "Resigned",
                "Terminated",
                "Retired",
                "Suspended",
                "Inactive",
              ].includes(
                profile.status
              ) && (
                <button
                  type="button"
                  onClick={
                    openDeactivationForm
                  }
                  aria-pressed={activeQuickAction === "deactivate" || deactivationOpen}
                  style={getQuickActionButtonStyle(activeQuickAction === "deactivate" || deactivationOpen)}
                >
                  Deactivate Employee
                </button>
              )}

              {[
                "Suspended",
                "Inactive",
              ].includes(
                profile.status
              ) && (
                <button
                  type="button"
                  onClick={
                    openReactivationForm
                  }
                  aria-pressed={activeQuickAction === "reactivate" || reactivationOpen}
                  style={getQuickActionButtonStyle(activeQuickAction === "reactivate" || reactivationOpen)}
                >
                  Reactivate Employee
                </button>
              )}

              <button
                type="button"
                onClick={() => activateProfileAction("transfer")}
                disabled={
                  [
                    "Resigned",
                    "Terminated",
                    "Retired",
                  ].includes(
                    profile.status
                  )
                }
                aria-pressed={requestedProfileAction === "transfer"}
                style={{
                  ...getRouteActionButtonStyle("transfer", requestedProfileAction),
                  opacity:
                    [
                      "Resigned",
                      "Terminated",
                      "Retired",
                    ].includes(
                      profile.status
                    )
                      ? 0.5
                      : 1,
                  cursor:
                    [
                      "Resigned",
                      "Terminated",
                      "Retired",
                    ].includes(
                      profile.status
                    )
                      ? "not-allowed"
                      : "pointer",
                }}
              >
                Transfer Employee
                {requestedProfileAction === "transfer" ? " • Active" : ""}
              </button>
          <button
            type="button"
            onClick={
              openJobChangeForm
            }
            disabled={
              [
                "Resigned",
                "Terminated",
                "Retired",
                "Suspended",
                "Inactive",
              ].includes(
                profile.status
              )
            }
            style={{
              ...getQuickActionButtonStyle(activeQuickAction === "job-change" || jobChangeOpen),
              opacity:
                [
                  "Resigned",
                  "Terminated",
                  "Retired",
                  "Suspended",
                  "Inactive",
                ].includes(profile.status)
                  ? 0.5
                  : 1,
              cursor:
                [
                  "Resigned",
                  "Terminated",
                  "Retired",
                  "Suspended",
                  "Inactive",
                ].includes(profile.status)
                  ? "not-allowed"
                  : "pointer",
            }}
          >
            Job Change
          </button>
              <button
                type="button"
                onClick={() => activateProfileAction("promotion")}
                disabled={
                  [
                    "Resigned",
                    "Terminated",
                    "Retired",
                    "Suspended",
                    "Inactive",
                  ].includes(
                    profile.status
                  )
                }
                aria-pressed={requestedProfileAction === "promotion"}
                style={{
                  ...getRouteActionButtonStyle("promotion", requestedProfileAction),

                  opacity:
                    [
                      "Resigned",
                      "Terminated",
                      "Retired",
                      "Suspended",
                      "Inactive",
                    ].includes(
                      profile.status
                    )
                      ? 0.5
                      : 1,

                  cursor:
                    [
                      "Resigned",
                      "Terminated",
                      "Retired",
                      "Suspended",
                      "Inactive",
                    ].includes(
                      profile.status
                    )
                      ? "not-allowed"
                      : "pointer",
                }}
              >
                Promote Employee
                {requestedProfileAction === "promotion" ? " • Active" : ""}
              </button>
              <button
                type="button"
                onClick={() => activateProfileAction("leave")}
                aria-pressed={activeQuickAction === "leave" || leaveProfileOpen}
                style={getQuickActionButtonStyle(activeQuickAction === "leave" || leaveProfileOpen)}
              >
                Leave Profile{leaveProfileOpen ? " • Active" : ""}
              </button>

              {(getStoredOrganization()?.slug !== "zermatt-liquor-limited" ||
                (!profile.exitDate && ["Active", "Probation", "On Leave", "Suspended"].includes(profile.status))) && (
              <button
                type="button"
                onClick={() => {
                  setActiveQuickAction("onboarding");
                  navigate(
                    `/employees/${encodeURIComponent(
                      employeeNumber
                    )}/onboarding`,
                    { state: location.state }
                  );
                }}
                style={getQuickActionButtonStyle(activeQuickAction === "onboarding" || requestedProfileAction === "onboarding")}
              >
                {onboardingRecord?.status === "COMPLETED"
                  ? "Review Onboarding"
                  : onboardingRecord
                    ? "Continue Onboarding"
                    : "Start Onboarding"}
              </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setActiveQuickAction("payroll");
                  navigate(
                    `/payroll?employeeNumber=${encodeURIComponent(
                      employeeNumber
                    )}`,
                    { state: location.state }
                  );
                }}
                aria-pressed={activeQuickAction === "payroll" || requestedProfileAction === "payroll"}
                style={getQuickActionButtonStyle(activeQuickAction === "payroll" || requestedProfileAction === "payroll")}
              >
                Payroll
              </button>

              <button
                type="button"
                onClick={() => {
                  setActiveQuickAction("documents");
                  navigate(
                    `/documents?employeeNumber=${encodeURIComponent(
                      employeeNumber
                    )}`,
                    { state: location.state }
                  );
                }}
                aria-pressed={activeQuickAction === "documents" || requestedProfileAction === "documents"}
                style={getQuickActionButtonStyle(activeQuickAction === "documents" || requestedProfileAction === "documents")}
              >
                Documents
              </button>
            </div>
          </InformationCard>
          <div ref={leaveProfileRef}>
            <EmployeeLeaveProfilePanel employeeNumber={employeeNumber} open={leaveProfileOpen} onClose={() => navigate(`/employees/${encodeURIComponent(employeeNumber)}`, { state: location.state })} />
          </div>
        </div>
      )}
      {confirmationOpen &&
        !editing && (
        <form
          onSubmit={
            handleConfirmation
          }
          style={
            transferCardStyle
          }
        >
          <div
            style={
              transferHeaderStyle
            }
          >
            <div>
              <p
                style={
                  transferEyebrowStyle
                }
              >
                Employment Lifecycle
              </p>

              <h2
                style={
                  transferTitleStyle
                }
              >
                Confirm Employment
              </h2>

              <p
                style={
                  transferSubtitleStyle
                }
              >
                Confirm this employee's probation and
                transition the employment status to Active.
              </p>
            </div>

            <button
              type="button"
              onClick={
                cancelConfirmation
              }
              disabled={
                confirmationSaving
              }
              style={
                cancelButtonStyle
              }
            >
              Cancel
            </button>
          </div>

          <div
            style={
              transferSummaryStyle
            }
          >
            <div>
              <span
                style={
                  transferSummaryLabelStyle
                }
              >
                Employee
              </span>

              <strong
                style={
                  transferSummaryValueStyle
                }
              >
                {profile.name}
              </strong>
            </div>

            <div>
              <span
                style={
                  transferSummaryLabelStyle
                }
              >
                Current Status
              </span>

              <strong
                style={
                  transferSummaryValueStyle
                }
              >
                {profile.status}
              </strong>
            </div>

            <div>
              <span
                style={
                  transferSummaryLabelStyle
                }
              >
                New Status
              </span>

              <strong
                style={
                  transferSummaryValueStyle
                }
              >
                Active
              </strong>
            </div>
          </div>

          <div
            style={
              transferGridStyle
            }
          >
            <div>
              <label
                style={
                  labelStyle
                }
              >
                Confirmation Effective Date *
              </label>

              <input
                type="date"
                name="effectiveDate"
                value={
                  confirmationForm.effectiveDate
                }
                onChange={
                  handleConfirmationChange
                }
                disabled={
                  confirmationSaving
                }
                required
                style={
                  fieldStyle
                }
              />
            </div>

            <div>
              <label
                style={
                  labelStyle
                }
              >
                Reason
              </label>

              <input
                type="text"
                name="reason"
                value={
                  confirmationForm.reason
                }
                onChange={
                  handleConfirmationChange
                }
                disabled={
                  confirmationSaving
                }
                placeholder="e.g. Successful completion of probation"
                style={
                  fieldStyle
                }
              />
            </div>
          </div>

          <div
            style={{
              marginTop:
                "18px",
            }}
          >
            <label
              style={
                labelStyle
              }
            >
              Notes
            </label>

            <textarea
              name="notes"
              value={
                confirmationForm.notes
              }
              onChange={
                handleConfirmationChange
              }
              disabled={
                confirmationSaving
              }
              placeholder="Optional HR notes concerning this employment confirmation..."
              rows={4}
              style={
                transferTextareaStyle
              }
            />
          </div>

          <div
            style={
              transferFooterStyle
            }
          >
            <button
              type="button"
              onClick={
                cancelConfirmation
              }
              disabled={
                confirmationSaving
              }
              style={
                cancelButtonStyle
              }
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={
                confirmationSaving ||
                !confirmationForm.effectiveDate
              }
              style={{
                ...transferConfirmButtonStyle,

                opacity:
                  confirmationSaving ||
                  !confirmationForm.effectiveDate
                    ? 0.6
                    : 1,

                cursor:
                  confirmationSaving ||
                  !confirmationForm.effectiveDate
                    ? "not-allowed"
                    : "pointer",
              }}
            >
              {confirmationSaving
                ? "Confirming..."
                : "Confirm Employment"}
            </button>
          </div>
        </form>
      )}
            {suspensionOpen &&
        !editing && (
        <form
          onSubmit={
            handleSuspension
          }
          style={
            transferCardStyle
          }
        >
          <div
            style={
              transferHeaderStyle
            }
          >
            <div>
              <p
                style={
                  transferEyebrowStyle
                }
              >
                Employment Lifecycle
              </p>

              <h2
                style={
                  transferTitleStyle
                }
              >
                Suspend Employee
              </h2>

              <p
                style={
                  transferSubtitleStyle
                }
              >
                Record a controlled employee suspension period
                while preserving the permanent employment history.
              </p>
            </div>

            <button
              type="button"
              onClick={
                cancelSuspension
              }
              disabled={
                suspensionSaving
              }
              style={
                cancelButtonStyle
              }
            >
              Cancel
            </button>
          </div>


          <div
            style={
              transferSummaryStyle
            }
          >
            <div>
              <span
                style={
                  transferSummaryLabelStyle
                }
              >
                Employee
              </span>

              <strong
                style={
                  transferSummaryValueStyle
                }
              >
                {profile.name}
              </strong>
            </div>

            <div>
              <span
                style={
                  transferSummaryLabelStyle
                }
              >
                Current Status
              </span>

              <strong
                style={
                  transferSummaryValueStyle
                }
              >
                {profile.status}
              </strong>
            </div>
          </div>


          <div
            style={
              transferGridStyle
            }
          >
            <div>
              <label
                style={
                  labelStyle
                }
              >
                Suspension Effective Date *
              </label>

              <input
                type="date"
                name="effectiveDate"
                value={
                  suspensionForm.effectiveDate
                }
                onChange={
                  handleSuspensionChange
                }
                disabled={
                  suspensionSaving
                }
                required
                style={
                  fieldStyle
                }
              />
            </div>


            <div>
              <label
                style={
                  labelStyle
                }
              >
                Suspension End Date *
              </label>

              <input
                type="date"
                name="suspensionEndDate"
                value={
                  suspensionForm.suspensionEndDate
                }
                onChange={
                  handleSuspensionChange
                }
                min={
                  suspensionForm.effectiveDate
                }
                disabled={
                  suspensionSaving
                }
                required
                style={
                  fieldStyle
                }
              />
            </div>
          </div>


          {suspensionForm.effectiveDate &&
            suspensionForm.suspensionEndDate && (
              <div
                style={{
                  ...promotionOptionsMessageStyle,

                  marginTop:
                    "18px",
                }}
              >
                <strong>
                  Suspension Period
                </strong>

                <div
                  style={{
                    marginTop:
                      "7px",
                  }}
                >
                  {formatDate(
                    suspensionForm.effectiveDate
                  )}
                  {" \u2192 "}
                  {formatDate(
                    suspensionForm.suspensionEndDate
                  )}
                </div>

                <div
                  style={{
                    marginTop:
                      "3px",
                  }}
                >
                  Duration:{" "}
                  <strong>
                    {Math.floor(
                      (
                        new Date(
                          suspensionForm.suspensionEndDate
                        ) -
                        new Date(
                          suspensionForm.effectiveDate
                        )
                      ) /
                        (
                          1000 *
                          60 *
                          60 *
                          24
                        )
                    ) + 1}{" "}
                    calendar day(s)
                  </strong>
                </div>
              </div>
            )}


          <div
            style={{
              marginTop:
                "18px",
            }}
          >
            <label
              style={
                labelStyle
              }
            >
              Reason *
            </label>

            <input
              type="text"
              name="reason"
              value={
                suspensionForm.reason
              }
              onChange={
                handleSuspensionChange
              }
              disabled={
                suspensionSaving
              }
              required
              placeholder="e.g. Pending disciplinary investigation"
              style={
                fieldStyle
              }
            />
          </div>


          <div
            style={{
              marginTop:
                "18px",
            }}
          >
            <label
              style={
                labelStyle
              }
            >
              Notes
            </label>

            <textarea
              name="notes"
              value={
                suspensionForm.notes
              }
              onChange={
                handleSuspensionChange
              }
              disabled={
                suspensionSaving
              }
              placeholder="Optional HR notes concerning this suspension..."
              rows={4}
              style={
                transferTextareaStyle
              }
            />
          </div>


          <div
            style={{
              ...promotionOptionsMessageStyle,

              marginTop:
                "18px",
            }}
          >
            Submitting this suspension will change the employee's
            status to Suspended and disable linked CHRIS access.

            The recorded suspension end date represents the expected
            expiry or review date. Reactivation remains a separate
            controlled HR transaction.
          </div>


          <div
            style={
              transferFooterStyle
            }
          >
            <button
              type="button"
              onClick={
                cancelSuspension
              }
              disabled={
                suspensionSaving
              }
              style={
                cancelButtonStyle
              }
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={
                suspensionSaving ||
                !suspensionForm.effectiveDate ||
                !suspensionForm.suspensionEndDate ||
                !suspensionForm.reason.trim()
              }
              style={{
                ...transferConfirmButtonStyle,

                opacity:
                  suspensionSaving ||
                  !suspensionForm.effectiveDate ||
                  !suspensionForm.suspensionEndDate ||
                  !suspensionForm.reason.trim()
                    ? 0.6
                    : 1,

                cursor:
                  suspensionSaving ||
                  !suspensionForm.effectiveDate ||
                  !suspensionForm.suspensionEndDate ||
                  !suspensionForm.reason.trim()
                    ? "not-allowed"
                    : "pointer",
              }}
            >
              {suspensionSaving
                ? "Suspending..."
                : "Suspend Employee"}
            </button>
          </div>
        </form>
      )}

      {deactivationOpen &&
        !editing && (
        <form
          onSubmit={
            handleDeactivation
          }
          style={
            transferCardStyle
          }
        >
          <div
            style={
              transferHeaderStyle
            }
          >
            <div>
              <p
                style={
                  transferEyebrowStyle
                }
              >
                Employment Lifecycle
              </p>

              <h2
                style={
                  transferTitleStyle
                }
              >
                Deactivate Employee
              </h2>

              <p
                style={
                  transferSubtitleStyle
                }
              >
                Place this employee in Inactive status without
                recording an employment exit.
              </p>
            </div>

            <button
              type="button"
              onClick={
                cancelDeactivation
              }
              disabled={
                deactivationSaving
              }
              style={
                cancelButtonStyle
              }
            >
              Cancel
            </button>
          </div>

          <div
            style={
              transferSummaryStyle
            }
          >
            <div>
              <span
                style={
                  transferSummaryLabelStyle
                }
              >
                Employee
              </span>

              <strong
                style={
                  transferSummaryValueStyle
                }
              >
                {profile.name}
              </strong>
            </div>

            <div>
              <span
                style={
                  transferSummaryLabelStyle
                }
              >
                Current Status
              </span>

              <strong
                style={
                  transferSummaryValueStyle
                }
              >
                {profile.status}
              </strong>
            </div>
          </div>

          <div
            style={
              transferGridStyle
            }
          >
            <div>
              <label style={labelStyle}>
                Deactivation Effective Date *
              </label>

              <input
                type="date"
                name="effectiveDate"
                value={
                  deactivationForm.effectiveDate
                }
                onChange={
                  handleDeactivationChange
                }
                disabled={
                  deactivationSaving
                }
                required
                style={fieldStyle}
              />
            </div>

            <div>
              <label style={labelStyle}>
                Reason *
              </label>

              <input
                type="text"
                name="reason"
                value={
                  deactivationForm.reason
                }
                onChange={
                  handleDeactivationChange
                }
                disabled={
                  deactivationSaving
                }
                required
                placeholder="e.g. Temporary inactive employment status"
                style={fieldStyle}
              />
            </div>
          </div>

          <div
            style={{
              marginTop: "18px",
            }}
          >
            <label style={labelStyle}>
              Notes
            </label>

            <textarea
              name="notes"
              value={
                deactivationForm.notes
              }
              onChange={
                handleDeactivationChange
              }
              disabled={
                deactivationSaving
              }
              placeholder="Optional HR notes concerning this deactivation..."
              rows={4}
              style={
                transferTextareaStyle
              }
            />
          </div>

          <div
            style={{
              ...promotionOptionsMessageStyle,
              marginTop: "18px",
            }}
          >
            Submitting this transaction will change the employee
            to Inactive status and disable linked CHRIS access.
            This is not an exit transaction and the employee can
            later be reactivated through the controlled Reactivate
            Employee process.
          </div>

          <div style={transferFooterStyle}>
            <button
              type="button"
              onClick={cancelDeactivation}
              disabled={deactivationSaving}
              style={cancelButtonStyle}
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={
                deactivationSaving ||
                !deactivationForm.effectiveDate ||
                !deactivationForm.reason.trim()
              }
              style={{
                ...transferConfirmButtonStyle,
                opacity:
                  deactivationSaving ||
                  !deactivationForm.effectiveDate ||
                  !deactivationForm.reason.trim()
                    ? 0.6
                    : 1,
                cursor:
                  deactivationSaving ||
                  !deactivationForm.effectiveDate ||
                  !deactivationForm.reason.trim()
                    ? "not-allowed"
                    : "pointer",
              }}
            >
              {deactivationSaving
                ? "Deactivating..."
                : "Deactivate Employee"}
            </button>
          </div>
        </form>
      )}

      {reactivationOpen &&
        !editing && (
        <form
          onSubmit={
            handleReactivation
          }
          style={
            transferCardStyle
          }
        >
          <div
            style={
              transferHeaderStyle
            }
          >
            <div>
              <p
                style={
                  transferEyebrowStyle
                }
              >
                Employment Lifecycle
              </p>

              <h2
                style={
                  transferTitleStyle
                }
              >
                Reactivate Employee
              </h2>

              <p
                style={
                  transferSubtitleStyle
                }
              >
                Return this employee to active employment status
                and restore linked CHRIS access.
              </p>
            </div>

            <button
              type="button"
              onClick={
                cancelReactivation
              }
              disabled={
                reactivationSaving
              }
              style={
                cancelButtonStyle
              }
            >
              Cancel
            </button>
          </div>


          <div
            style={
              transferSummaryStyle
            }
          >
            <div>
              <span
                style={
                  transferSummaryLabelStyle
                }
              >
                Employee
              </span>

              <strong
                style={
                  transferSummaryValueStyle
                }
              >
                {profile.name}
              </strong>
            </div>

            <div>
              <span
                style={
                  transferSummaryLabelStyle
                }
              >
                Current Status
              </span>

              <strong
                style={
                  transferSummaryValueStyle
                }
              >
                {profile.status}
              </strong>
            </div>

            {profile.status ===
              "Suspended" &&
              profile.suspensionEndDate && (
                <div>
                  <span
                    style={
                      transferSummaryLabelStyle
                    }
                  >
                    Suspension Review Date
                  </span>

                  <strong
                    style={
                      transferSummaryValueStyle
                    }
                  >
                    {formatDate(
                      profile.suspensionEndDate
                    )}
                  </strong>
                </div>
              )}
          </div>


          <div
            style={
              transferGridStyle
            }
          >
            <div>
              <label
                style={
                  labelStyle
                }
              >
                Reactivation Effective Date *
              </label>

              <input
                type="date"
                name="effectiveDate"
                value={
                  reactivationForm.effectiveDate
                }
                onChange={
                  handleReactivationChange
                }
                disabled={
                  reactivationSaving
                }
                required
                style={
                  fieldStyle
                }
              />
            </div>

            <div>
              <label
                style={
                  labelStyle
                }
              >
                Reason *
              </label>

              <input
                type="text"
                name="reason"
                value={
                  reactivationForm.reason
                }
                onChange={
                  handleReactivationChange
                }
                disabled={
                  reactivationSaving
                }
                required
                placeholder="e.g. Suspension review completed"
                style={
                  fieldStyle
                }
              />
            </div>
          </div>


          <div
            style={{
              marginTop:
                "18px",
            }}
          >
            <label
              style={
                labelStyle
              }
            >
              Notes
            </label>

            <textarea
              name="notes"
              value={
                reactivationForm.notes
              }
              onChange={
                handleReactivationChange
              }
              disabled={
                reactivationSaving
              }
              placeholder="Optional HR notes concerning this reactivation..."
              rows={4}
              style={
                transferTextareaStyle
              }
            />
          </div>


          <div
            style={{
              ...promotionOptionsMessageStyle,

              marginTop:
                "18px",
            }}
          >
            Submitting this reactivation will return the employee
            to Active status and restore linked CHRIS access.

            The original suspension period remains permanently
            preserved in Employment History.
          </div>


          <div
            style={
              transferFooterStyle
            }
          >
            <button
              type="button"
              onClick={
                cancelReactivation
              }
              disabled={
                reactivationSaving
              }
              style={
                cancelButtonStyle
              }
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={
                reactivationSaving ||
                !reactivationForm.effectiveDate ||
                !reactivationForm.reason.trim()
              }
              style={{
                ...transferConfirmButtonStyle,

                opacity:
                  reactivationSaving ||
                  !reactivationForm.effectiveDate ||
                  !reactivationForm.reason.trim()
                    ? 0.6
                    : 1,

                cursor:
                  reactivationSaving ||
                  !reactivationForm.effectiveDate ||
                  !reactivationForm.reason.trim()
                    ? "not-allowed"
                    : "pointer",
              }}
            >
              {reactivationSaving
                ? "Reactivating..."
                : "Reactivate Employee"}
            </button>
          </div>
        </form>
      )}

      {transferOpen &&
        !editing && (
        <form
          ref={transferWorkflowRef}
          className="employee-workflow"
          onSubmit={
            handleTransfer
          }
          style={
            transferCardStyle
          }
        >
          <div
            style={
              transferHeaderStyle
            }
          >
            <div>
              <p
                style={
                  transferEyebrowStyle
                }
              >
                Employee Movement
              </p>

              <h2
                style={
                  transferTitleStyle
                }
              >
                Transfer Employee
              </h2>

              <p
                style={
                  transferSubtitleStyle
                }
              >
                Move this employee to another organization location
                while preserving the permanent employment history.
              </p>
            </div>
          </div>

          <div
            style={
              transferSummaryStyle
            }
          >
            <div>
              <span
                style={
                  transferSummaryLabelStyle
                }
              >
                Employee
              </span>

              <strong
                style={
                  transferSummaryValueStyle
                }
              >
                {profile.name}
              </strong>
            </div>

            <div>
              <span
                style={
                  transferSummaryLabelStyle
                }
              >
                Current Location
              </span>

              <strong
                style={
                  transferSummaryValueStyle
                }
              >
                {profile.locationName}
                {profile.locationCode
                  ? ` (${profile.locationCode})`
                  : ""}
              </strong>
            </div>
          </div>

          <div
            style={
              transferGridStyle
            }
          >
            <div>
              <label
                style={
                  labelStyle
                }
              >
                Transfer To *
              </label>

              <select
                name="locationId"
                value={
                  transferForm.locationId
                }
                onChange={
                  handleTransferChange
                }
                disabled={
                  transferSaving
                }
                required
                style={workflowFieldStyle}
              >
                <option value="">
                  Select destination
                </option>

                {locations
                  .filter(
                    (location) =>
                      location.id !==
                      profile.locationId
                  )
                  .map(
                    (location) => (
                      <option
                        key={
                          location.id
                        }
                        value={
                          location.id
                        }
                      >
                        {location.name}
                        {location.code
                          ? ` (${location.code})`
                          : ""}
                      </option>
                    )
                  )}
              </select>
            </div>

            <div>
              <label htmlFor="transferEffectiveDate" style={labelStyle}>
                Transfer Effective Date *
              </label>

              <input
                type="date"
                id="transferEffectiveDate"
                name="effectiveDate"
                value={
                  transferForm.effectiveDate
                }
                onChange={
                  handleTransferChange
                }
                disabled={
                  transferSaving
                }
                required
                style={workflowFieldStyle}
              />
            </div>

            <div>
              <label
                style={
                  labelStyle
                }
              >
                Reason
              </label>

              <input
                type="text"
                name="reason"
                value={
                  transferForm.reason
                }
                onChange={
                  handleTransferChange
                }
                disabled={
                  transferSaving
                }
                placeholder="e.g. Operational deployment"
                style={workflowFieldStyle}
              />
            </div>
          </div>

          <div
            style={{
              marginTop:
                "18px",
            }}
          >
            <label
              style={
                labelStyle
              }
            >
              Notes
            </label>

            <textarea
              name="notes"
              value={
                transferForm.notes
              }
              onChange={
                handleTransferChange
              }
              disabled={
                transferSaving
              }
              placeholder="Optional HR notes concerning this transfer..."
              rows={4}
              style={
                transferTextareaStyle
              }
            />
          </div>

          <div
            style={
              transferFooterStyle
            }
          >
            <button
              type="button"
              onClick={
                cancelTransfer
              }
              disabled={
                transferSaving
              }
              style={workflowCancelButtonStyle}
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={
                transferSaving
              }
              style={{
                ...transferConfirmButtonStyle,
                opacity:
                  transferSaving
                    ? 0.7
                    : 1,
              }}
            >
              {transferSaving
                ? "Transferring..."
                : "Confirm Transfer"}
            </button>
          </div>
        </form>
      )}
  {jobChangeOpen &&
    !editing && (
    <form
      onSubmit={
        handleJobChange
      }
      style={
        promotionCardStyle
      }
    >
      <div
        style={
          promotionHeaderStyle
        }
      >
        <div>
          <p
            style={
              promotionEyebrowStyle
            }
          >
            Employee Movement
          </p>

          <h2
            style={
              promotionTitleStyle
            }
          >
            Job Change
          </h2>

          <p
            style={
              promotionSubtitleStyle
            }
          >
            Record a controlled lateral move, department
            reassignment, role reclassification, designation
            correction, or organizational restructuring.
          </p>
        </div>

        <button
          type="button"
          onClick={
            cancelJobChange
          }
          disabled={
            jobChangeSaving
          }
          style={
            cancelButtonStyle
          }
        >
          Cancel
        </button>
      </div>


      <div
        style={
          promotionOptionsMessageStyle
        }
      >
        <strong>
          Current Assignment
        </strong>

        <div
          style={{
            marginTop:
              "7px",
          }}
        >
          Department:{" "}
          <strong>
            {
              profile.department ||
              "Not Assigned"
            }
          </strong>
        </div>

        <div
          style={{
            marginTop:
              "3px",
          }}
        >
          Designation:{" "}
          <strong>
            {
              profile.designation ||
              "Not Assigned"
            }
          </strong>
        </div>
      </div>


      {jobChangeCatalogLoading ? (
        <div
          style={
            promotionOptionsMessageStyle
          }
        >
          Loading available departments and designations...
        </div>
      ) : (
        <>
          <div
            style={
              promotionGridStyle
            }
          >
            <div>
              <label
                style={
                  labelStyle
                }
              >
                New Department *
              </label>

              <select
                name="departmentId"
                value={
                  jobChangeForm
                    .departmentId
                }
                onChange={
                  handleJobChangeChange
                }
                disabled={
                  jobChangeSaving
                }
                required
                style={
                  fieldStyle
                }
              >
                <option value="">
                  Select department
                </option>

                {Array.from(
                  new Map(
                    jobChangeCatalog
                      .filter(
                        (designation) =>
                          designation
                            .department?.id
                      )
                      .map(
                        (designation) => [
                          designation
                            .department
                            .id,
                          designation
                            .department,
                        ]
                      )
                  ).values()
                )
                  .sort(
                    (a, b) =>
                      a.name.localeCompare(
                        b.name
                      )
                  )
                  .map(
                    (department) => (
                      <option
                        key={
                          department.id
                        }
                        value={
                          department.id
                        }
                      >
                        {
                          department.name
                        }
                      </option>
                    )
                  )}
              </select>

              <p
                style={
                  promotionFieldHintStyle
                }
              >
                Select the organizational department that will
                own the employee's new role.
              </p>
            </div>


            <div>
              <label
                style={
                  labelStyle
                }
              >
                New Designation *
              </label>

              <select
                name="designationId"
                value={
                  jobChangeForm
                    .designationId
                }
                onChange={
                  handleJobChangeChange
                }
                disabled={
                  jobChangeSaving ||
                  !jobChangeForm
                    .departmentId
                }
                required
                style={
                  fieldStyle
                }
              >
                <option value="">
                  Select designation
                </option>

                {jobChangeCatalog
                  .filter(
                    (designation) =>
                      designation
                        .department?.id ===
                      jobChangeForm
                        .departmentId
                  )
                  .sort(
                    (a, b) => {
                      const levelA =
                        a.careerLevel ??
                        999999;

                      const levelB =
                        b.careerLevel ??
                        999999;

                      if (
                        levelA !==
                        levelB
                      ) {
                        return (
                          levelA -
                          levelB
                        );
                      }

                      return a.name
                        .localeCompare(
                          b.name
                        );
                    }
                  )
                  .map(
                    (designation) => (
                      <option
                        key={
                          designation.id
                        }
                        value={
                          designation.id
                        }
                      >
                        {
                          designation.name
                        }
                        {
                          designation
                            .careerLevel !=
                          null
                            ? ` - Level ${designation.careerLevel}`
                            : ""
                        }
                      </option>
                    )
                  )}
              </select>

              <p
                style={
                  promotionFieldHintStyle
                }
              >
                Only active designations mapped to the selected
                department are available.
              </p>
            </div>
          </div>


          <div
            style={{
              ...promotionGridStyle,
              marginTop:
                "18px",
            }}
          >
            <div>
              <label htmlFor="jobChangeEffectiveDate" style={labelStyle}>
                Job Change Effective Date *
              </label>

              <input
                type="date"
                id="jobChangeEffectiveDate"
                name="effectiveDate"
                value={
                  jobChangeForm
                    .effectiveDate
                }
                onChange={
                  handleJobChangeChange
                }
                disabled={
                  jobChangeSaving
                }
                required
                style={
                  fieldStyle
                }
              />
            </div>


            <div>
              <label htmlFor="jobChangeReason" style={labelStyle}>
                Job Change Reason *
              </label>

              <input
                type="text"
                id="jobChangeReason"
                name="reason"
                value={jobChangeForm.reason}
                onChange={
                  handleJobChangeChange
                }
                disabled={
                  jobChangeSaving
                }
                required
                placeholder="e.g. Role reclassification"
                style={
                  fieldStyle
                }
              />
            </div>
          </div>


          <div
            style={{
              marginTop:
                "18px",
            }}
          >
            <label
              style={
                labelStyle
              }
            >
              Notes
            </label>

            <textarea
              name="notes"
              value={
                jobChangeForm.notes
              }
              onChange={
                handleJobChangeChange
              }
              disabled={
                jobChangeSaving
              }
              placeholder="Optional HR notes concerning this Job Change..."
              rows={4}
              style={
                promotionTextareaStyle
              }
            />
          </div>


          <div
            style={
              promotionFooterStyle
            }
          >
            <button
              type="button"
              onClick={
                cancelJobChange
              }
              disabled={
                jobChangeSaving
              }
              style={
                cancelButtonStyle
              }
            >
              Cancel
            </button>

            <button
              type="submit"
              disabled={
                jobChangeSaving ||
                !jobChangeForm
                  .departmentId ||
                !jobChangeForm
                  .designationId ||
                !jobChangeForm
                  .effectiveDate ||
                !jobChangeForm
                  .reason
                  .trim()
              }
              style={{
                ...promotionConfirmButtonStyle,

                opacity:
                  jobChangeSaving ||
                  !jobChangeForm
                    .departmentId ||
                  !jobChangeForm
                    .designationId ||
                  !jobChangeForm
                    .effectiveDate ||
                  !jobChangeForm
                    .reason
                    .trim()
                    ? 0.6
                    : 1,

                cursor:
                  jobChangeSaving ||
                  !jobChangeForm
                    .departmentId ||
                  !jobChangeForm
                    .designationId ||
                  !jobChangeForm
                    .effectiveDate ||
                  !jobChangeForm
                    .reason
                    .trim()
                    ? "not-allowed"
                    : "pointer",
              }}
            >
              {jobChangeSaving
                ? "Recording Job Change..."
                : "Confirm Job Change"}
            </button>
          </div>
        </>
      )}
    </form>
  )}

      {promotionOpen &&
        !editing && (
        <form
          ref={promotionWorkflowRef}
          className="employee-workflow"
          onSubmit={
            handlePromotion
          }
          style={
            promotionCardStyle
          }
        >
          <div
            style={
              promotionHeaderStyle
            }
          >
            <div>
              <p
                style={
                  promotionEyebrowStyle
                }
              >
                Career Progression
              </p>

              <h2
                style={
                  promotionTitleStyle
                }
              >
                Promote Employee
              </h2>

              <p
                style={
                  promotionSubtitleStyle
                }
              >
                Record a validated upward career movement using
                the organization's configured designation hierarchy.
              </p>
            </div>
          </div>


          <div
            style={
              promotionSummaryStyle
            }
          >
            <div>
              <span
                style={
                  promotionSummaryLabelStyle
                }
              >
                Employee
              </span>

              <strong
                style={
                  promotionSummaryValueStyle
                }
              >
                {profile.name}
              </strong>
            </div>


            <div>
              <span
                style={
                  promotionSummaryLabelStyle
                }
              >
                Department
              </span>

              <strong
                style={
                  promotionSummaryValueStyle
                }
              >
                {profile.department ||
                  "Not Assigned"}
              </strong>
            </div>


            <div>
              <span
                style={
                  promotionSummaryLabelStyle
                }
              >
                Current Designation
              </span>

              <strong
                style={
                  promotionSummaryValueStyle
                }
              >
                {promotionCareer
                  ?.currentDesignation
                  ?.name ||
                  profile.designation ||
                  "Not Assigned"}
              </strong>
            </div>


            <div>
              <span
                style={
                  promotionSummaryLabelStyle
                }
              >
                Career Track
              </span>

              <strong
                style={
                  promotionSummaryValueStyle
                }
              >
                {promotionCareer
                  ?.currentDesignation
                  ?.careerTrack ||
                  "Not Configured"}
              </strong>
            </div>


            <div>
              <span
                style={
                  promotionSummaryLabelStyle
                }
              >
                Current Level
              </span>

              <strong
                style={
                  promotionSummaryValueStyle
                }
              >
                {promotionCareer
                  ?.currentDesignation
                  ?.careerLevel != null
                    ? `Level ${promotionCareer.currentDesignation.careerLevel}`
                    : "Not Configured"}
              </strong>
            </div>
          </div>


          {promotionOptionsLoading ? (
            <div
              style={
                promotionOptionsMessageStyle
              }
            >
              Loading eligible promotion positions...
            </div>
          ) : promotionOptions.length ===
            0 ? (
            <div
              style={
                promotionNoOptionsStyle
              }
            >
              No higher career position is currently configured
              for this employee's career track.
            </div>
          ) : (
            <>
              <div
                style={
                  promotionGridStyle
                }
              >
                <div>
                  <label
                    style={
                      labelStyle
                    }
                  >
                    New Designation *
                  </label>

                  <select
                    name="designationId"
                    value={
                      promotionForm.designationId
                    }
                    onChange={
                      handlePromotionChange
                    }
                    disabled={
                      promotionSaving
                    }
                    required
                    style={workflowFieldStyle}
                  >
                    <option value="">
                      Select eligible position
                    </option>

                    {promotionOptions.map(
                      (designation) => (
                        <option
                          key={
                            designation.id
                          }
                          value={
                            designation.id
                          }
                        >
                          {designation.name}
                          {" - "}
                          Level {designation.careerLevel}
                        </option>
                      )
                    )}
                  </select>

                  <p
                    style={
                      promotionFieldHintStyle
                    }
                  >
                    Only active positions above the employee's
                    current level within the same career track
                    are available.
                  </p>
                </div>


                <div>
                  <label
                    style={
                      labelStyle
                    }
                  >
                    Effective Date *
                  </label>

                  <input
                    type="date"
                    name="effectiveDate"
                    value={
                      promotionForm.effectiveDate
                    }
                    onChange={
                      handlePromotionChange
                    }
                    disabled={
                      promotionSaving
                    }
                    required
                    style={workflowFieldStyle}
                  />
                </div>


                <div>
                  <label
                    style={
                      labelStyle
                    }
                  >
                    Reason
                  </label>

                  <input
                    type="text"
                    name="reason"
                    value={
                      promotionForm.reason
                    }
                    onChange={
                      handlePromotionChange
                    }
                    disabled={
                      promotionSaving
                    }
                    placeholder="e.g. Performance-based promotion"
                    style={workflowFieldStyle}
                  />
                </div>
              </div>


              <div
                style={{
                  marginTop:
                    "18px",
                }}
              >
                <label
                  style={
                    labelStyle
                  }
                >
                  Notes
                </label>

                <textarea
                  name="notes"
                  value={
                    promotionForm.notes
                  }
                  onChange={
                    handlePromotionChange
                  }
                  disabled={
                    promotionSaving
                  }
                  placeholder="Optional HR notes concerning this career promotion..."
                  rows={4}
                  style={
                    promotionTextareaStyle
                  }
                />
              </div>


              <div
                style={
                  promotionFooterStyle
                }
              >
                <button
                  type="button"
                  onClick={
                    cancelPromotion
                  }
                  disabled={
                    promotionSaving
                  }
                  style={workflowCancelButtonStyle}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={
                    promotionSaving ||
                    !promotionForm.designationId
                  }
                  style={{
                    ...promotionConfirmButtonStyle,

                    opacity:
                      promotionSaving ||
                      !promotionForm.designationId
                        ? 0.6
                        : 1,

                    cursor:
                      promotionSaving ||
                      !promotionForm.designationId
                        ? "not-allowed"
                        : "pointer",
                  }}
                >
                  {promotionSaving
                    ? "Recording Promotion..."
                    : "Confirm Promotion"}
                </button>
              </div>
            </>
          )}
        </form>
      )}
      {!editing && (
        <section
          className="chris-employee-lifecycle"
          style={
            historySectionStyle
          }
        >
          <div
            style={
              historyHeaderStyle
            }
          >
            <div>
              <p
                style={
                  historyEyebrowStyle
                }
              >
                Employee Lifecycle
              </p>

              <h2
                style={
                  historyTitleStyle
                }
              >
                Employment History
              </h2>

              <p
                style={
                  historySubtitleStyle
                }
              >
                Permanent record of employment lifecycle events,
                status changes and location movements.
              </p>
            </div>

            <div
              style={
                historyCountStyle
              }
            >
                            {employmentEpisodes.length} episode
              {employmentEpisodes.length === 1
                ? ""
                : "s"}
              {" \u2022 "}
              {lifecycleHistory.length} event
              {lifecycleHistory.length === 1
                ? ""
                : "s"}
            </div>
          </div>

                    <EmploymentServiceSummary
            employeeNumber={
              employeeNumber
            }
          />

          <div
            style={
              episodeSectionStyle
            }
          >
            <div
              style={
                episodeSectionHeaderStyle
              }
            >
              <div>
                <div
                  style={
                    episodeSectionTitleStyle
                  }
                >
                  Employment Episodes
                </div>

                <div
                  style={
                    episodeSectionSubtitleStyle
                  }
                >
                  Distinct periods of service under this permanent employee identity.
                </div>
              </div>

              <span
                style={
                  episodeIdentityBadgeStyle
                }
              >
                Permanent ID: {profile.id}
              </span>
            </div>

            {episodesLoading ? (
              <div
                style={
                  episodeEmptyStyle
                }
              >
                Loading employment episodes...
              </div>
            ) : episodesError ? (
              <div
                style={
                  historyErrorStyle
                }
              >
                {episodesError}
              </div>
            ) : employmentEpisodes.length ===
              0 ? (
              <div
                style={
                  episodeEmptyStyle
                }
              >
                No employment episodes have been recorded for this employee yet.
              </div>
            ) : (
              <div
                style={
                  episodeGridStyle
                }
              >
                {employmentEpisodes.map(
                  (episode) => (
                    <EmploymentEpisode
                      key={
                        episode.id
                      }
                      episode={
                        episode
                      }
                    />
                  )
                )}
              </div>
            )}
          </div>

          <div
            style={
              lifecycleDividerStyle
            }
          >
            <span>
              Lifecycle Timeline
            </span>
          </div>
{lifecycleLoading ? (
            <div
              style={
                historyEmptyStyle
              }
            >
              Loading employment history...
            </div>
          ) : lifecycleError ? (
            <div
              style={
                historyErrorStyle
              }
            >
              {lifecycleError}
            </div>
          ) : lifecycleHistory.length === 0 ? (
            <div
              style={
                historyEmptyStyle
              }
            >
              No lifecycle events have been recorded for this employee yet.
            </div>
          ) : (
            <div
              style={
                timelineStyle
              }
            >
              {lifecycleHistory.map(
                (
                  event,
                  index
                ) => (
                  <LifecycleEvent
                    key={
                      event.id
                    }
                    event={
                      event
                    }
                    isLast={
                      index ===
                      lifecycleHistory.length - 1
                    }
                  />
                )
              )}
            </div>
          )}
        </section>
      )}
</div>
  );
}

function EmploymentEpisode({
  episode,
}) {
  const isCurrent =
    !episode.endDate;

  const startDepartment =
    episode.startDepartment?.name ||
    "Not Assigned";

  const startDesignation =
    episode.startDesignation?.name ||
    "Not Assigned";

  const startLocation =
    episode.startLocation?.name ||
    "Not Assigned";

  const endDepartment =
    episode.endDepartment?.name ||
    startDepartment;

  const endDesignation =
    episode.endDesignation?.name ||
    startDesignation;

  const endLocation =
    episode.endLocation?.name ||
    startLocation;

  const structureChanged =
    startDepartment !==
      endDepartment ||
    startDesignation !==
      endDesignation ||
    startLocation !==
      endLocation;

  return (
    <div
      style={{
        ...episodeCardStyle,

        border:
          isCurrent
            ? "1px solid rgba(8,122,67,0.30)"
            : "1px solid rgba(212,175,55,0.24)",

        boxShadow:
          isCurrent
            ? "0 10px 26px rgba(8,122,67,0.08)"
            : "0 8px 22px rgba(15,23,42,0.04)",
      }}
    >
      <div
        style={
          episodeTopRowStyle
        }
      >
        <div>
          <div
            style={
              episodeNumberStyle
            }
          >
            Episode {episode.sequenceNumber}
          </div>

          <div
            style={
              episodeDateRangeStyle
            }
          >
            {formatLongDate(
              episode.startDate
            )}
            {" \u2192 "}
            {isCurrent
              ? "Present"
              : formatLongDate(
                  episode.endDate
                )}
          </div>
        </div>

        <span
          style={{
            ...episodeStatusBadgeStyle,

            background:
              isCurrent
                ? "rgba(8,122,67,0.10)"
                : "rgba(212,175,55,0.12)",

            color:
              isCurrent
                ? "#087A43"
                : "#8A6B12",

            border:
              isCurrent
                ? "1px solid rgba(8,122,67,0.18)"
                : "1px solid rgba(212,175,55,0.24)",
          }}
        >
          {isCurrent
            ? "CURRENT"
            : "CLOSED"}
        </span>
      </div>

      <div
        style={
          episodeDetailsGridStyle
        }
      >
        <EpisodeDetail
          label="Started As"
          value={
            formatEmployeeStatus(
              episode.startStatus
            )
          }
        />

        <EpisodeDetail
          label="Department"
          value={
            structureChanged
              ? `${startDepartment} \u2192 ${endDepartment}`
              : startDepartment
          }
        />

        <EpisodeDetail
          label="Designation"
          value={
            structureChanged
              ? `${startDesignation} \u2192 ${endDesignation}`
              : startDesignation
          }
        />

        <EpisodeDetail
          label="Location"
          value={
            structureChanged
              ? `${startLocation} \u2192 ${endLocation}`
              : startLocation
          }
        />

        {episode.startReason && (
          <EpisodeDetail
            label="Start Reason"
            value={
              episode.startReason
            }
          />
        )}

        {!isCurrent &&
          episode.endStatus && (
          <EpisodeDetail
            label="Ended As"
            value={
              formatEmployeeStatus(
                episode.endStatus
              )
            }
          />
        )}

        {!isCurrent &&
          episode.endReason && (
          <EpisodeDetail
            label="Exit Reason"
            value={
              episode.endReason
            }
          />
        )}

        {episode.notes && (
          <EpisodeDetail
            label="Episode Notes"
            value={
              episode.notes
            }
          />
        )}
      </div>
    </div>
  );
}


function EpisodeDetail({
  label,
  value,
}) {
  return (
    <div
      style={
        episodeDetailStyle
      }
    >
      <div
        style={
          episodeDetailLabelStyle
        }
      >
        {label}
      </div>

      <div
        style={
          episodeDetailValueStyle
        }
      >
        {value || "-"}
      </div>
    </div>
  );
}

function LifecycleEvent({
  event,
  isLast,
}) {
  const performedByName =
    [
      event.performedBy?.firstName,
      event.performedBy?.lastName,
    ]
      .filter(Boolean)
      .join(" ");

  const fromLocation =
    event.fromLocation?.name ||
    "Not Assigned";

  const toLocation =
    event.toLocation?.name ||
    "Not Assigned";


  /*
  ============================================================
  SUSPENSION PERIOD
  ============================================================

  Suspension duration is calculated from the lifecycle
  effective date through the recorded suspension end date.

  The calculation is inclusive:
  14 Aug -> 14 Aug = 1 calendar day
  14 Aug -> 20 Aug = 7 calendar days
  ============================================================
  */

  let suspensionDurationDays =
    null;

  if (
    event.eventType ===
      "SUSPENDED" &&
    event.effectiveDate &&
    event.suspensionEndDate
  ) {
    const startDate =
      new Date(
        event.effectiveDate
      );

    const endDate =
      new Date(
        event.suspensionEndDate
      );

    const startUtc =
      Date.UTC(
        startDate.getUTCFullYear(),
        startDate.getUTCMonth(),
        startDate.getUTCDate()
      );

    const endUtc =
      Date.UTC(
        endDate.getUTCFullYear(),
        endDate.getUTCMonth(),
        endDate.getUTCDate()
      );

    suspensionDurationDays =
      Math.floor(
        (
          endUtc -
          startUtc
        ) /
          (
            1000 *
            60 *
            60 *
            24
          )
      ) + 1;
  }


  return (
    <div
      style={{
        position:
          "relative",

        display:
          "grid",

        gridTemplateColumns:
          "34px 1fr",

        gap:
          "15px",
      }}
    >
      <div
        style={{
          position:
            "relative",

          display:
            "flex",

          justifyContent:
            "center",
        }}
      >
        <div
          style={
            timelineDotStyle
          }
        />

        {!isLast && (
          <div
            style={
              timelineLineStyle
            }
          />
        )}
      </div>


      <div
        style={{
          paddingBottom:
            isLast
              ? 0
              : "24px",
        }}
      >
        <div
          style={
            lifecycleCardStyle
          }
        >
          <div
            style={
              lifecycleTopRowStyle
            }
          >
            <div>
              <div
                style={
                  lifecycleEventTitleStyle
                }
              >
                {formatLifecycleEvent(
                  event.eventType
                )}
              </div>

              <div
                style={
                  lifecycleDateStyle
                }
              >
                {formatLongDate(
                  event.effectiveDate
                )}
              </div>
            </div>

            <span
              style={
                lifecycleEventBadgeStyle
              }
            >
              {event.eventType}
            </span>
          </div>


          {(event.previousStatus ||
            event.newStatus) &&
            event.previousStatus !==
              event.newStatus && (
              <HistoryDetail
                label="Status"
                value={`${formatEmployeeStatus(
                  event.previousStatus
                )} \u2192 ${formatEmployeeStatus(
                  event.newStatus
                )}`}
              />
            )}


          {event.eventType ===
            "SUSPENDED" &&
            event.suspensionEndDate && (
              <>
                <HistoryDetail
                  label="Suspension Period"
                  value={`${formatLongDate(
                    event.effectiveDate
                  )} \u2192 ${formatLongDate(
                    event.suspensionEndDate
                  )}`}
                />

                <HistoryDetail
                  label="Duration"
                  value={
                    suspensionDurationDays
                      ? `${suspensionDurationDays} calendar ${
                          suspensionDurationDays ===
                          1
                            ? "day"
                            : "days"
                        }`
                      : "-"
                  }
                />
              </>
            )}


          {(event.fromLocation ||
            event.toLocation) &&
            event.fromLocation?.id !==
              event.toLocation?.id && (
              <HistoryDetail
                label="Location"
                value={`${fromLocation} \u2192 ${toLocation}`}
              />
            )}


          {(event.previousDepartment ||
            event.newDepartment) &&
            event.previousDepartment?.id !==
              event.newDepartment?.id && (
              <HistoryDetail
                label="Department"
                value={`${event.previousDepartment?.name ||
                  "Not Assigned"} \u2192 ${event.newDepartment?.name ||
                  "Not Assigned"}`}
              />
            )}


          {(event.previousDesignation ||
            event.newDesignation) &&
            event.previousDesignation?.id !==
              event.newDesignation?.id && (
              <HistoryDetail
                label="Designation"
                value={`${event.previousDesignation?.name ||
                  "Not Assigned"} \u2192 ${event.newDesignation?.name ||
                  "Not Assigned"}`}
              />
            )}


          {event.reason && (
            <HistoryDetail
              label="Reason"
              value={
                event.reason
              }
            />
          )}


          {event.notes && (
            <HistoryDetail
              label="Notes"
              value={
                event.notes
              }
            />
          )}


          <HistoryDetail
            label="Performed By"
            value={
              performedByName ||
              event.performedBy?.email ||
              "System"
            }
          />
        </div>
      </div>
    </div>
  );
}

function HistoryDetail({
  label,
  value,
}) {
  return (
    <div
      style={
        historyDetailStyle
      }
    >
      <span
        style={
          historyDetailLabelStyle
        }
      >
        {label}
      </span>

      <span
        style={
          historyDetailValueStyle
        }
      >
        {value || "-"}
      </span>
    </div>
  );
}

function formatLifecycleEvent(
  eventType
) {
  const labels = {
    JOINED:
      "Joined Organization",
    CONFIRMED:
      "Employment Confirmed",
    TRANSFERRED:
      "Employee Transferred",
    PROMOTED:
      "Employee Promoted",
    JOB_CHANGED:
      "Job Changed",
    SUSPENDED:
      "Employee Suspended",
    REACTIVATED:
      "Employee Reactivated",
    DEACTIVATED:
      "Employee Deactivated",
    EXITED:
      "Employee Exited",
    REINSTATED:
      "Employee Reinstated",
    REHIRED:
      "Employee Rehired",
  };

  return (
    labels[eventType] ||
    eventType
  );
}

function formatLongDate(
  value
) {
  if (!value) {
    return "-";
  }

  return new Date(
    value
  ).toLocaleDateString(
    "en-NG",
    {
      day:
        "2-digit",
      month:
        "short",
      year:
        "numeric",
    }
  );
}
function FormField({
  label,
  name,
  value,
  onChange,
  type = "text",
  required = false,
  disabled = false,
}) {
  return (
    <div>
      <label
        htmlFor={name}
        style={
          labelStyle
        }
      >
        {label}
        {required
          ? " *"
          : ""}
      </label>

      <input
        id={name}
        name={name}
        type={type}
        value={
          value || ""
        }
        onChange={
          onChange
        }
        required={
          required
        }
        disabled={
          disabled
        }
        style={
          fieldStyle
        }
      />
    </div>
  );
}

function ErrorMessage({
  message,
}) {
  return (
    <div
      style={
        errorStyle
      }
    >
      {message}
    </div>
  );
}

function getRouteActionButtonStyle(action, activeAction) {
  const active = action === activeAction;
  return getQuickActionButtonStyle(active);
}
function safeSortByDisplayName(items) {
  return (Array.isArray(items) ? items : [])
    .filter(Boolean)
    .slice()
    .sort((a, b) => {
      const aName = safeDisplayValue(a?.name || a?.label || a?.code);
      const bName = safeDisplayValue(b?.name || b?.label || b?.code);
      return aName.localeCompare(bName, undefined, {
        sensitivity: "base",
        numeric: true,
      });
    });
}

function safeDisplayValue(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(safeDisplayValue).filter(Boolean).join(", ");
  if (typeof value === "object") {
    const candidate = value.name ?? value.label ?? value.value ?? value.code ?? value.title ?? value.description ?? value.id;
    if (candidate === value) return "";
    return safeDisplayValue(candidate);
  }
  return String(value);
}

function formatGender(value) {
  switch (String(value || "").trim().toUpperCase()) {
    case "MALE":
      return "Male";
    case "FEMALE":
      return "Female";
    case "OTHER":
      return "Other";
    case "UNSPECIFIED":
    default:
      return "Not Specified";
  }
}

function normalizeGenderValue(value) {
  const normalized = String(value || "").trim().toUpperCase();
  return ["MALE", "FEMALE", "OTHER", "UNSPECIFIED"].includes(normalized)
    ? normalized
    : "UNSPECIFIED";
}


function formatDate(
  value
) {
  if (!value) {
    return "-";
  }

  return new Date(
    value
  ).toLocaleDateString();
}

function toDateInput(
  value
) {
  if (!value) {
    return "";
  }

  return new Date(
    value
  )
    .toISOString()
    .slice(0, 10);
}


function InformationCard({
  title,
  children,
}) {
  return (
    <div
      style={
        informationCardStyle
      }
    >
      <h2
        style={
          informationTitleStyle
        }
      >
        {title}
      </h2>

      {children}
    </div>
  );
}

function InfoRow({
  label,
  value,
}) {
  return (
    <div
      style={
        infoRowStyle
      }
    >
      <span
        style={
          infoLabelStyle
        }
      >
        {label}
      </span>

      <span
        style={
          infoValueStyle
        }
      >
        {value || "-"}
      </span>
    </div>
  );
}

function ActionButton({
  text,
}) {
  return (
    <button
      type="button"
      style={
        actionButtonStyle
      }
    >
      {text}
    </button>
  );
}

const pageStyle = {
  width: "100%",
  maxWidth: "1200px",
  margin: "0 auto",
  color: "#F7FBF8",
};

const loadingStyle = {
  padding: "40px",
  textAlign: "center",
  color: "var(--chris-text-secondary)",
  fontSize: "14px",
};

const backButtonStyle = {
  border: "1px solid rgba(212,175,55,.55)",
  background: "rgba(212,175,55,.06)",
  color: "#D4AF37",
  borderRadius: "10px",
  fontSize: "14px",
  fontWeight: "800",
  cursor: "pointer",
  padding: "10px 14px",
  marginBottom: "22px",
};

const headerCardStyle = {
  background: "var(--chris-ui-panel-background, linear-gradient(135deg, rgba(12,38,26,.98), rgba(5,14,10,.99)))",
  border: "var(--chris-ui-panel-border, 1px solid rgba(212,175,55,.42))",
  borderRadius: "var(--chris-ui-panel-radius, var(--chris-radius-card))",
  padding: "26px",
  marginBottom: "22px",
  boxShadow: "var(--chris-ui-panel-shadow, 0 18px 46px rgba(0,0,0,.28))",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "20px",
  flexWrap: "wrap",
  color: "var(--chris-text-main, #F7FBF8)",
};

const profileIdentityStyle = {
  display: "flex",
  alignItems: "center",
  gap: "18px",
};

const avatarStyle = {
  width: "72px",
  height: "72px",
  borderRadius: "50%",
  background: "rgba(212,175,55,.12)",
  color: "#D4AF37",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: "24px",
  fontWeight: "800",
  flexShrink: 0,
};

const eyebrowStyle = {
  margin: "0 0 5px",
  color: "#AFC3B7",
  fontSize: "13px",
  fontWeight: "600",
};

const nameStyle = {
  margin: 0,
  color: "#FFFFFF",
  fontSize: "28px",
  fontWeight: "800",
};

const subtitleStyle = {
  margin: "6px 0 0",
  color: "#B8C9C0",
  fontSize: "14px",
};

const employeeNumberStyle = {
  margin: "5px 0 0",
  color: "#D4AF37",
  fontSize: "13px",
  fontWeight: "700",
};

const cardsGridStyle = {
  display: "grid",
  gridTemplateColumns:
    "repeat(auto-fit, minmax(320px, 1fr))",
  gap: "22px",
};

const informationCardStyle = {
  padding: "24px",
  minHeight: "260px",
  background:
    "var(--chris-ui-panel-background, linear-gradient(145deg, rgba(12,38,26,.94), rgba(7,18,13,.98)))",
  border: "var(--chris-ui-panel-border, 1px solid var(--chris-border-gold))",
  borderRadius: "var(--chris-ui-panel-radius, var(--chris-radius-card))",
  boxShadow: "var(--chris-ui-panel-shadow, var(--chris-shadow-card))",
  color: "var(--chris-text-main, var(--chris-text-main))",
};

const informationTitleStyle = {
  margin: "0 0 18px",
  color: "#D4AF37",
  fontSize: "18px",
  fontWeight: "800",
};

const infoRowStyle = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "flex-start",
  gap: "20px",
  padding: "13px 0",
  borderBottom: "1px solid rgba(212,175,55,.16)",
};

const infoLabelStyle = {
  color: "#AFC3B7",
  fontSize: "var(--chris-font-sm)",
  fontWeight: "600",
};

const infoValueStyle = {
  color: "#F7FBF8",
  fontSize: "var(--chris-font-sm)",
  fontWeight: "800",
  textAlign: "right",
  wordBreak: "break-word",
};

const actionsGridStyle = {
  display: "grid",
  gridTemplateColumns:
    "repeat(2, 1fr)",
  gap: "12px",
};

const getQuickActionButtonStyle = (active = false) => ({
  ...actionButtonStyle,
  border: active ? "2px solid #F0D66D" : actionButtonStyle.border,
  background: active ? "#D4AF37" : actionButtonStyle.background,
  color: active ? "#07110C" : actionButtonStyle.color,
  boxShadow: active ? "0 0 0 2px rgba(212,175,55,.12)" : "none",
});

const actionButtonStyle = {
  border: "1px solid rgba(212,175,55,.34)",
  background: "rgba(255,255,255,.025)",
  color: "#D4AF37",
  borderRadius: "10px",
  padding: "12px",
  fontSize: "13px",
  fontWeight: "700",
  cursor: "pointer",
};

const editCardStyle = {
  marginTop: "22px",
  padding: "26px",
  background:
    "var(--chris-ui-panel-background, linear-gradient(145deg, rgba(12,38,26,.96), rgba(7,18,13,.98)))",
  border: "var(--chris-ui-panel-border, 1px solid var(--chris-border-gold))",
  borderRadius: "var(--chris-ui-panel-radius, var(--chris-radius-card))",
  boxShadow: "var(--chris-ui-panel-shadow, var(--chris-shadow-card))",
  color: "var(--chris-text-main, var(--chris-text-main))",
};

const editHeaderStyle = {
  display: "flex",
  justifyContent:
    "space-between",
  alignItems:
    "flex-start",
  gap: "20px",
  flexWrap: "wrap",
  marginBottom: "25px",
};

const editTitleStyle = {
  margin: 0,
  color: "var(--chris-text-main)",
  fontSize: "var(--chris-font-xl)",
  fontWeight: "800",
};

const editSubtitleStyle = {
  margin: "6px 0 0",
  color: "var(--chris-text-secondary)",
  fontSize: "var(--chris-font-sm)",
};

const formGridStyle = {
  display: "grid",
  gridTemplateColumns:
    "repeat(auto-fit, minmax(260px, 1fr))",
  gap: "20px",
};

const labelStyle = {
  display: "block",
  marginBottom: "7px",
  color: "var(--chris-text-secondary)",
  fontSize: "var(--chris-font-sm)",
  fontWeight: "700",
};

const fieldStyle = {
  width: "100%",
  boxSizing: "border-box",
  padding: "12px 13px",
  borderRadius: "var(--chris-radius-md)",
  border: "1px solid var(--chris-border-soft)",
  background: "var(--chris-input-bg)",
  color: "var(--chris-text-main)",
  WebkitTextFillColor: "var(--chris-text-main)",
  caretColor: "var(--chris-gold)",
  opacity: 1,
  fontSize: "var(--chris-font-sm)",
  fontFamily: "var(--chris-font-family)",
  outline: "none",
};

const buttonGroupStyle = {
  display: "flex",
  gap: "10px",
};

const saveButtonStyle = {
  border: "none",
  background: "#087A43",
  color: "#FFFFFF",
  borderRadius: "9px",
  padding: "11px 18px",
  fontSize: "13px",
  fontWeight: "700",
  cursor: "pointer",
};

const cancelButtonStyle = {
  border:
    "1px solid #CBD5E1",
  background: "#FFFFFF",
  color: "var(--chris-text-muted)",
  borderRadius: "9px",
  padding: "11px 18px",
  fontSize: "13px",
  fontWeight: "700",
  cursor: "pointer",
};

const successStyle = {
  padding: "14px 16px",
  marginBottom: "18px",
  background: "#ECFDF5",
  border:
    "1px solid #A7F3D0",
  color: "#047857",
  borderRadius: "10px",
  fontSize: "14px",
  fontWeight: "700",
};

const errorStyle = {
  padding: "14px 16px",
  marginBottom: "18px",
  background: "#FEF2F2",
  border:
    "1px solid #FECACA",
  color: "#B91C1C",
  borderRadius: "10px",
  fontSize: "14px",
  fontWeight: "700",
};

const workflowFieldStyle = {
  ...fieldStyle,
  border: "1px solid rgba(212,175,55,.34)",
  background: "#081a12",
  color: "var(--chris-text-main)",
  WebkitTextFillColor: "var(--chris-text-main)",
  colorScheme: "dark",
  outlineOffset: "2px",
};

const workflowCancelButtonStyle = {
  border: "1px solid rgba(212,175,55,.42)",
  background: "rgba(255,255,255,.025)",
  color: "var(--chris-gold)",
  borderRadius: "var(--chris-radius-md)",
  padding: "11px 18px",
  fontSize: "13px",
  fontWeight: 800,
  cursor: "pointer",
};
const transferCardStyle = {
  marginTop: "22px",
  padding: "clamp(18px, 3vw, 26px)",
  scrollMarginTop: "96px",
  color: "var(--chris-text-main, var(--chris-text-main))",
  background: "var(--chris-ui-panel-background, linear-gradient(145deg,rgba(12,38,26,.98),rgba(5,14,10,.99)))",
  border: "var(--chris-ui-panel-border, 1px solid var(--chris-border-gold))",
  borderRadius: "var(--chris-ui-panel-radius, var(--chris-radius-card))",
  boxShadow: "var(--chris-ui-panel-shadow, 0 18px 46px rgba(0,0,0,.30))",
};

const transferHeaderStyle = {
  display:
    "flex",
  justifyContent:
    "space-between",
  alignItems:
    "flex-start",
  gap:
    "20px",
  flexWrap:
    "wrap",
  marginBottom:
    "22px",
};

const transferEyebrowStyle = {
  margin:
    "0 0 4px",
  color:
    "var(--chris-gold)",
  fontSize:
    "11px",
  fontWeight:
    "800",
  textTransform:
    "uppercase",
  letterSpacing:
    "0.06em",
};

const transferTitleStyle = {
  margin:
    0,
  color:
    "var(--chris-text-main)",
  fontSize:
    "21px",
  fontWeight:
    "800",
};

const transferSubtitleStyle = {
  margin:
    "6px 0 0",
  color:
    "var(--chris-text-secondary)",
  fontSize:
    "13px",
  lineHeight:
    "1.6",
};

const transferSummaryStyle = {
  display:
    "grid",
  gridTemplateColumns:
    "repeat(auto-fit, minmax(240px, 1fr))",
  gap:
    "14px",
  padding:
    "16px",
  marginBottom:
    "20px",
  background:
    "rgba(8,122,67,.12)",
  border:
    "1px solid rgba(212,175,55,.24)",
  borderRadius:
    "12px",
};

const transferSummaryLabelStyle = {
  display:
    "block",
  marginBottom:
    "5px",
  color:
    "var(--chris-gold)",
  fontSize:
    "11px",
  fontWeight:
    "700",
  textTransform:
    "uppercase",
};

const transferSummaryValueStyle = {
  color:
    "var(--chris-text-main)",
  fontSize:
    "14px",
};

const transferGridStyle = {
  display:
    "grid",
  gridTemplateColumns:
    "repeat(auto-fit, minmax(240px, 1fr))",
  gap:
    "18px",
};

const transferTextareaStyle = {
  ...workflowFieldStyle,
  width: "100%",
  boxSizing: "border-box",
  minHeight: "108px",
  resize: "vertical",
};

const transferFooterStyle = {
  display:
    "flex",
  justifyContent:
    "flex-end",
  gap:
    "10px",
  marginTop:
    "22px",
};

const transferConfirmButtonStyle = {
  border: "1px solid #e6c955",
  background: "linear-gradient(135deg,#d4af37,#f0d66d)",
  color: "#07110c",
  borderRadius: "var(--chris-radius-md)",
  padding: "11px 18px",
  fontSize: "13px",
  fontWeight: 900,
  cursor: "pointer",
  boxShadow: "0 9px 24px rgba(212,175,55,.18)",
};
const promotionCardStyle = {
  ...transferCardStyle,
};

const promotionHeaderStyle = {
  display:
    "flex",

  justifyContent:
    "space-between",

  alignItems:
    "flex-start",

  gap:
    "20px",

  flexWrap:
    "wrap",

  marginBottom:
    "22px",
};

const promotionEyebrowStyle = {
  margin:
    "0 0 4px",

  color:
    "var(--chris-gold)",

  fontSize:
    "11px",

  fontWeight:
    "800",

  textTransform:
    "uppercase",

  letterSpacing:
    "0.06em",
};

const promotionTitleStyle = {
  margin:
    0,

  color:
    "var(--chris-text-main)",

  fontSize:
    "21px",

  fontWeight:
    "800",
};

const promotionSubtitleStyle = {
  margin:
    "6px 0 0",

  color:
    "var(--chris-text-secondary)",

  fontSize:
    "13px",

  lineHeight:
    "1.6",
};

const promotionSummaryStyle = {
  display:
    "grid",

  gridTemplateColumns:
    "repeat(auto-fit, minmax(220px, 1fr))",

  gap:
    "14px",

  padding:
    "16px",

  marginBottom:
    "20px",

  background:
    "rgba(8,122,67,.12)",

  border:
    "1px solid rgba(212,175,55,.24)",

  borderRadius:
    "12px",
};

const promotionSummaryLabelStyle = {
  display:
    "block",

  marginBottom:
    "5px",

  color:
    "var(--chris-gold)",

  fontSize:
    "11px",

  fontWeight:
    "700",

  textTransform:
    "uppercase",
};

const promotionSummaryValueStyle = {
  color:
    "var(--chris-text-main)",

  fontSize:
    "14px",
};

const promotionGridStyle = {
  display:
    "grid",

  gridTemplateColumns:
    "repeat(auto-fit, minmax(240px, 1fr))",

  gap:
    "18px",
};

const promotionFieldHintStyle = {
  margin:
    "6px 0 0",

  color:
    "var(--chris-text-secondary)",

  fontSize:
    "11px",

  lineHeight:
    "1.5",
};

const promotionOptionsMessageStyle = {
  padding:
    "18px",

  marginBottom:
    "18px",

  borderRadius:
    "12px",

  background:
    "rgba(255,255,255,.035)",

  border:
    "1px solid #CBD5E1",

  color:
    "var(--chris-text-muted)",

  fontSize:
    "13px",

  fontWeight:
    "700",

  textAlign:
    "center",
};

const promotionNoOptionsStyle = {
  padding:
    "18px",

  marginBottom:
    "18px",

  borderRadius:
    "12px",

  background:
    "rgba(212,175,55,.08)",

  border:
    "1px solid rgba(212,175,55,.34)",

  color:
    "var(--chris-gold)",

  fontSize:
    "13px",

  fontWeight:
    "700",

  lineHeight:
    "1.6",
};
const promotionTextareaStyle = {
  ...transferTextareaStyle,
};

const promotionFooterStyle = {
  display:
    "flex",

  justifyContent:
    "flex-end",

  gap:
    "10px",

  marginTop:
    "22px",
};

const promotionConfirmButtonStyle = {
  ...transferConfirmButtonStyle,
};
const episodeSectionStyle = {
  marginBottom:
    "28px",

  padding:
    "20px",

  border:
    "1px solid rgba(8,122,67,0.14)",

  borderRadius:
    "15px",

  background:
    "linear-gradient(145deg, rgba(12,38,26,.94), rgba(7,18,13,.98))",
};

const episodeSectionHeaderStyle = {
  display:
    "flex",

  justifyContent:
    "space-between",

  alignItems:
    "flex-start",

  gap:
    "16px",

  flexWrap:
    "wrap",

  marginBottom:
    "16px",
};

const episodeSectionTitleStyle = {
  color:
    "#087A43",

  fontSize:
    "16px",

  fontWeight:
    "900",
};

const episodeSectionSubtitleStyle = {
  marginTop:
    "4px",

  color:
    "var(--chris-text-secondary)",

  fontSize:
    "12px",

  lineHeight:
    "1.5",
};

const episodeIdentityBadgeStyle = {
  padding:
    "6px 10px",

  borderRadius:
    "999px",

  background:
    "rgba(212,175,55,0.10)",

  border:
    "1px solid rgba(212,175,55,0.24)",

  color:
    "#72560C",

  fontSize:
    "10px",

  fontWeight:
    "900",
};

const episodeGridStyle = {
  display:
    "grid",

  gridTemplateColumns:
    "repeat(auto-fit, minmax(300px, 1fr))",

  gap:
    "14px",
};

const episodeCardStyle = {
  padding:
    "18px",

  borderRadius:
    "var(--chris-ui-panel-radius, 14px)",

  background:
    "var(--chris-ui-panel-background, #FFFFFF)",

  position:
    "relative",

  overflow:
    "hidden",
};

const episodeTopRowStyle = {
  display:
    "flex",

  justifyContent:
    "space-between",

  alignItems:
    "flex-start",

  gap:
    "12px",

  marginBottom:
    "14px",
};

const episodeNumberStyle = {
  color:
    "var(--chris-text-main)",

  fontSize:
    "15px",

  fontWeight:
    "900",
};

const episodeDateRangeStyle = {
  marginTop:
    "4px",

  color:
    "var(--chris-text-secondary)",

  fontSize:
    "12px",

  fontWeight:
    "700",
};

const episodeStatusBadgeStyle = {
  padding:
    "5px 8px",

  borderRadius:
    "999px",

  fontSize:
    "9px",

  fontWeight:
    "900",

  letterSpacing:
    "0.05em",
};

const episodeDetailsGridStyle = {
  display:
    "grid",

  gridTemplateColumns:
    "repeat(auto-fit, minmax(180px, 1fr))",

  gap:
    "10px 16px",

  paddingTop:
    "12px",

  borderTop:
    "1px solid #E8EFEB",
};

const episodeDetailStyle = {
  minWidth:
    0,
};

const episodeDetailLabelStyle = {
  color:
    "var(--chris-text-secondary)",

  fontSize:
    "10px",

  fontWeight:
    "800",

  textTransform:
    "uppercase",

  letterSpacing:
    "0.04em",
};

const episodeDetailValueStyle = {
  marginTop:
    "3px",

  color:
    "var(--chris-text-main)",

  fontSize:
    "12px",

  fontWeight:
    "800",

  lineHeight:
    "1.45",

  wordBreak:
    "break-word",
};

const episodeEmptyStyle = {
  padding:
    "20px",

  textAlign:
    "center",

  border:
    "1px dashed rgba(8,122,67,0.20)",

  borderRadius:
    "12px",

  color:
    "var(--chris-text-secondary)",

  fontSize:
    "12px",

  background:
    "rgba(248,252,249,0.80)",
};

const lifecycleDividerStyle = {
  display:
    "flex",

  alignItems:
    "center",

  gap:
    "12px",

  margin:
    "4px 0 18px",

  color:
    "#087A43",

  fontSize:
    "12px",

  fontWeight:
    "900",

  textTransform:
    "uppercase",

  letterSpacing:
    "0.05em",
};

const historySectionStyle = {
  marginTop: "22px",
  padding: "26px",
  background: "var(--chris-ui-panel-background)",
  color: "var(--chris-text-main)",
  border: "var(--chris-ui-panel-border)",
  borderRadius: "var(--chris-ui-panel-radius)",
  boxShadow: "var(--chris-ui-panel-shadow)",
};

const historyHeaderStyle = {
  display: "flex",
  justifyContent:
    "space-between",
  alignItems:
    "flex-start",
  gap: "20px",
  flexWrap: "wrap",
  marginBottom: "26px",
};

const historyEyebrowStyle = {
  margin: "0 0 4px",
  color: "var(--chris-text-secondary)",
  fontSize: "11px",
  fontWeight: "800",
  textTransform:
    "uppercase",
  letterSpacing:
    "0.06em",
};

const historyTitleStyle = {
  margin: 0,
  color: "#087A43",
  fontSize: "21px",
  fontWeight: "800",
};

const historySubtitleStyle = {
  margin: "6px 0 0",
  color: "var(--chris-text-secondary)",
  fontSize: "13px",
  lineHeight: "1.6",
};

const historyCountStyle = {
  padding: "7px 11px",
  borderRadius: "999px",
  background: "#F0FDF4",
  border:
    "1px solid #BBF7D0",
  color: "#047857",
  fontSize: "12px",
  fontWeight: "800",
};

const timelineStyle = {
  display: "flex",
  flexDirection: "column",
};

const timelineDotStyle = {
  width: "12px",
  height: "12px",
  marginTop: "8px",
  borderRadius: "50%",
  background: "#087A43",
  border:
    "3px solid #D1FAE5",
  boxSizing: "content-box",
  zIndex: 2,
};

const timelineLineStyle = {
  position: "absolute",
  top: "25px",
  bottom: "-8px",
  width: "2px",
  background: "#D1E5DB",
};

const lifecycleCardStyle = {
  padding: "17px",
  background: "var(--chris-ui-panel-background, rgba(255,255,255,.025))",
  border:
    "var(--chris-ui-panel-border, 1px solid #DDECE4)",
  borderRadius: "var(--chris-ui-panel-radius, 13px)",
};

const lifecycleTopRowStyle = {
  display: "flex",
  justifyContent:
    "space-between",
  alignItems:
    "flex-start",
  gap: "12px",
  flexWrap: "wrap",
  marginBottom: "12px",
};

const lifecycleEventTitleStyle = {
  color: "var(--chris-text-main)",
  fontSize: "15px",
  fontWeight: "800",
};

const lifecycleDateStyle = {
  marginTop: "3px",
  color: "var(--chris-text-secondary)",
  fontSize: "12px",
};

const lifecycleEventBadgeStyle = {
  padding: "5px 8px",
  borderRadius: "999px",
  background: "#E8F5EF",
  color: "#087A43",
  fontSize: "9px",
  fontWeight: "900",
  letterSpacing:
    "0.04em",
};

const historyDetailStyle = {
  display: "grid",
  gridTemplateColumns:
    "130px 1fr",
  gap: "12px",
  padding: "8px 0",
  borderTop:
    "1px solid #E8EFEB",
};

const historyDetailLabelStyle = {
  color: "var(--chris-text-secondary)",
  fontSize: "12px",
  fontWeight: "700",
};

const historyDetailValueStyle = {
  color: "var(--chris-text-main)",
  fontSize: "12px",
  fontWeight: "700",
};

const historyEmptyStyle = {
  padding: "28px",
  textAlign: "center",
  background: "rgba(255,255,255,.035)",
  border:
    "1px dashed #CBD5E1",
  borderRadius: "12px",
  color: "var(--chris-text-secondary)",
  fontSize: "13px",
};

const historyErrorStyle = {
  padding: "14px 16px",
  background: "#FEF2F2",
  border:
    "1px solid #FECACA",
  borderRadius: "10px",
  color: "#B91C1C",
  fontSize: "13px",
  fontWeight: "700",
};
export default EmployeeProfile;
