const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("offer terms expose only the recorded month-end amount to payroll viewers in scope", async () => {
  let handler, reads = 0;
  const rate = {amount:"70560.00", fullMonthlyGross:"84000", currency:"NGN"};
  const prisma = {
    employee:{ findFirst:async()=>({id:"employee",locationId:"branch"}) },
    $queryRawUnsafe:async(sql,...params)=>{
      reads++;
      assert.deepEqual(params,["org","employee","2027-01-01"]);
      assert.match(sql,/effectiveFrom/);
      return [rate];
    }
  };
  const router = {use(){},post(){},get(url,fn){if(url==="/:employeeNumber")handler=fn;}};
  const modules = {
    express:{Router:()=>router}, "../config/prisma":prisma,
    "../middleware/authMiddleware":{requireAnyPermission:()=>()=>{}},
    "../services/zermattOfferEntitlementService":{resolveZermattOfferTerms:async()=>({hireDate:"2027-01-01"})}
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,"../src/routes/zermattOfferTermsRoutes.js"),"utf8"),{require:k=>modules[k],module:{},console});
  const auth={organizationId:"org",organization:{slug:"zermatt-liquor-limited"},availableLocations:[{id:"branch"}],permissions:[]};
  const run=()=>handler({auth,params:{employeeNumber:"ZLLTEST"}},{json:r=>r,status(){return this;}});
  assert.equal((await run()).data.endMonthGross,undefined);
  assert.equal(reads,0);
  auth.permissions=["payroll.view"];
  assert.equal((await run()).data.endMonthGross,70560);
  rate.fullMonthlyGross=null;
  assert.equal((await run()).data.endMonthGross,undefined);
  auth.activeLocationId="elsewhere";
  assert.equal((await run()).status,"error");
  assert.equal(reads,2);
});