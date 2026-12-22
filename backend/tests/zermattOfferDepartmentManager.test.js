const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("department manager lookup requires an accessible employee and ranks the assigned manager first", async () => {
  let handler, where, accessible=true;
  const prisma={employee:{
    findFirst:async q=>{
      assert.equal(q.where.locationId,"branch");
      assert.equal(q.where.organizationId,"org");
      return accessible ? {id:"self",departmentId:"dept",locationId:"branch",designation:{reportsToDesignationId:"lead"},lineManagerAssignments:[{managerEmployeeId:"assigned"}]} : null;
    },
    findMany:async q=>{where=q.where;return [{id:"other"},{id:"assigned"}];}
  }};
  const router = {use(){},post(){},get(url,fn){if(url==="/managers/search")handler=fn;}};
  const modules = {
    express:{Router:()=>router}, "../config/prisma":prisma,
    "../middleware/authMiddleware":{requireAnyPermission:()=>()=>{}},
    "../services/zermattOfferEntitlementService":{resolveZermattOfferTerms:async()=>({hireDate:"2027-01-01"})}
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../src/routes/zermattOfferTermsRoutes.js"),"utf8"),{require:k=>modules[k],module:{},console});
  const auth={organizationId:"org",organization:{slug:"zermatt-liquor-limited"},activeLocationId:"branch"};
  const run=(employeeNumber,name="")=>handler({auth,query:{employeeNumber,name}},{json:r=>r,status(){return this;}});
  assert.equal((await run("")).status,"error");
  assert.equal((await run("ZLLTEST")).data[0].id,"assigned");
  assert.equal(where.NOT.id,"self");
  assert.equal(where.exitDate,null);
  assert.ok(!where.status.in.includes("SUSPENDED"));
  assert.equal(where.OR[1].managedEmployeeAssignments.some.employee.departmentId,"dept");
  assert.equal(where.OR[2].designationId,"lead");
  assert.equal(where.OR[2].locationId,"branch");
  await run("ZLLTEST","team lead");
  assert.equal(where.AND.length,2);
  accessible=false;
  assert.equal((await run("ZLLTEST")).status,"error");
});