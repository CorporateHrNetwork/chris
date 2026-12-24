const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const path=require("node:path");
const read=file=>fs.readFileSync(path.join(__dirname,"../src",file),"utf8");
const access={exports:{}};
vm.runInNewContext(read("services/zermattHrFinancialAccessService.js"),{module:access,require:()=>({})});
const routes={};
const router={use(){}};
for (const verb of ["post","patch","get","delete","put"]) router[verb]=(url,...handlers)=>{routes[verb+url]=handlers;};
const multer=()=>({single:()=>()=>{}});multer.memoryStorage=()=>({});
const employee={findFirst:async({where})=>where.id==="foreign"?null:{locationId:where.employeeNumber==="OUT"?"B":"A"}};
const ok=async()=>({});
const modules={
 express:{Router:()=>router},multer,
 "../config/prisma":{employee,$queryRawUnsafe:async()=>[{employeeId:"foreign"}]},
 "../middleware/authMiddleware":{requirePermission:key=>(req,res,next)=>req.auth.permissions.includes(key)?next():res.status(403).json({})},
 "../services/zermattHrFinancialAccessService":access.exports,
 "../services/payrollOperationsService":{operationalError:(code,message,statusCode)=>Object.assign(new Error(message),{code,statusCode})},
 "../services/zermattVariablePayrollService":{createVariableInput:ok,createDeductionPlan:ok,updateVariableInput:ok,updateDeductionPlan:ok},
 "../services/payrollDraftFreshnessService":{markDraftRunsRecalculationRequired:ok}
};
vm.runInNewContext(read("routes/payrollRoutes.js"),{module:{exports:{}},console,Buffer,process,require:id=>modules[id]||{}});
async function run(route,changes={},employeeNumber="IN",kind="ALLOWANCE",gateOnly=false){
 const req={auth:{organizationId:"z",organization:{slug:"zermatt-liquor-limited"},roles:["HR & Admin Officer - Branch"],permissions:["payroll.view"],activeLocationId:"A",availableLocations:[{id:"A"}],locationScope:"ASSIGNED_LOCATIONS",...changes},params:{id:"row"},body:{employeeNumber,kind}};
 const res={status(n){this.code=n;return this},json(){return this.code}};
 const [gate,save]=routes[route];
 return gate(req,res,()=>gateOnly?200:save(req,res));
}
test("branch payroll entries are scoped without payroll management",async()=>{
 for(const kind of ["ALLOWANCE","DEDUCTION"]) assert.equal(await run("post/variable-inputs",{},"IN",kind),201);
 assert.equal(await run("post/deduction-plans"),201);
 for(const route of ["post/variable-inputs","post/deduction-plans"]){
   assert.equal(await run(route,{},"OUT"),403);
   assert.equal(await run(route,{roles:["Branch Accountant"]}),403);
   assert.equal(await run(route,{organization:{slug:"elsewhere"}}),403);
   assert.equal(await run(route,{permissions:[]}),403);
   assert.equal(await run(route,{activeLocationId:"B"}),403);
   assert.equal(await run(route,{activeLocationId:null,locationScope:"ALL_LOCATIONS"}),403);
   assert.equal(await run(route,{activeLocationId:null}),201);
 }
 for(const route of ["patch/variable-inputs/:id","patch/deduction-plans/:id"]) assert.equal(await run(route),403);
 for(const route of ["get/variable-inputs/template","post/variable-inputs/bulk/preview","post/variable-inputs/bulk/import"]) assert.equal(await run(route,{},"IN","ALLOWANCE",true),200);
 for(const route of ["post/variable-components","delete/variable-inputs/:id","delete/deduction-plans/:id"]) assert.equal(await run(route,{},"IN","ALLOWANCE",true),403);
});