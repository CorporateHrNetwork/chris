const test = require("node:test");
const assert = require("node:assert/strict");
const {buildProvisioningPreview} = require("../src/services/leaveEntitlementProvisioningService");

test("V3 uses individual levels, excludes uncovered types and refuses generic annual defaults", async () => {
  const level = levelNumber => ({isActive:true, levelNumber});
  const empty={findMany:async()=>[]};
  const tx={
    leavePolicy:{findMany:async()=>[{id:"p",leaveTypeId:"annual",leaveType:{code:"ANNUAL"},
      entitlementDays:30,entitlementRules:{hierarchyVersion:"V3"},eligibilityRules:{employmentTypes:["Full-Time","Expatriate"]}}]},
    employee:{findMany:async()=>["Full-Time","Part-time","Full-Time"].map((employmentType,i)=>({
      id:String(i),employmentType,designation:{employmentLevel:level(202)},
      employmentLevelAssignments:i===0?[{employmentLevel:level(201)}]:[]
    }))},
    leaveBalance:empty,leaveRequest:{groupBy:async()=>[]},leaveEntitlementAllocation:empty,
    leaveEntitlementMatrixRule:{findMany:async()=>[{levelNumber:201,leavePolicyId:"p",defaultEntitlement:14,newHireTreatment:"FULL"}]}
  };
  const {rows}=await buildProvisioningPreview({organizationId:"org",leaveYear:2026,tx,newHire:true});
  assert.equal(rows[0].proposedOpeningBalance,14);
  assert.equal(rows[1].status,"INELIGIBLE");
  assert.equal(rows[2].status,"ENTITLEMENT_MATRIX_REQUIRED");
});