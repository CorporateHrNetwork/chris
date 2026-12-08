const path = require("path");

require("dotenv").config({
  path: path.join(__dirname, "../.env"),
});

const app = require("./app");
const prisma = require("./config/prisma");
const {
  createWorkforceSnapshotScheduler,
  shouldAutoStartSnapshotScheduler,
} = require("./services/workforceSnapshotScheduler");
const {
  createZermattAnnualCarryoverScheduler,
} = require("./services/zermattAnnualCarryoverScheduler");
const { createPayrollPeriodAutomationScheduler } = require("./services/payrollPeriodAutomationScheduler");

const { createScheduler } = require("./services/performanceEvaluationService");
const performanceEvaluationScheduler = createScheduler(prisma);

const { createZermattCelebrationScheduler } = require("./services/zermattCelebrationScheduler");
const celebrationScheduler = createZermattCelebrationScheduler({ prisma });

const { createZermattProbationScheduler } = require("./services/zermattProbationScheduler");
const probationScheduler = createZermattProbationScheduler({ prisma });

const { createPayrollStageEmailScheduler } = require("./services/payrollStageEmailService");
const payrollStageEmailScheduler = createPayrollStageEmailScheduler({ prisma });
const { createDisciplinaryTaskScheduler } = require("./services/disciplinaryTaskScheduler");
const disciplinaryTaskScheduler = createDisciplinaryTaskScheduler({ prisma });
const { createSupportWhatsAppScheduler } = require("./services/supportDeskService");
const supportWhatsAppScheduler = createSupportWhatsAppScheduler({ prisma });
const { commenceLeave } = require("./services/leaveService");
const { createZermattLeaveCommencementScheduler } = require("./services/zermattLeaveCommencementScheduler");
const leaveCommencementScheduler = createZermattLeaveCommencementScheduler({ prisma, commenceLeave });
const PORT = process.env.PORT || 5000;
const paystackConfigured = Boolean(String(process.env.PAYSTACK_SECRET_KEY || "").trim());

console.log(`CHRIS Paystack configured: ${paystackConfigured ? "YES" : "NO"}`);

const snapshotScheduler = createWorkforceSnapshotScheduler({ prisma });
const annualCarryoverScheduler = createZermattAnnualCarryoverScheduler({ prisma });
const payrollPeriodAutomationScheduler = createPayrollPeriodAutomationScheduler({ prisma });
const server = app.listen(PORT, async () => {
  console.log(`CHRIS API running on http://localhost:${PORT}`);
  const benefitPreparation=require("./services/zermattBenefitPreparationReadiness");
  benefitPreparation.storageReady(prisma).then(ready=>console.log(`CHRIS_TRANSPORT_PREPARATION_STORAGE_READY=${ready}; ENABLED=${benefitPreparation.preparationEnabled()}`));
  performanceEvaluationScheduler.start();
  celebrationScheduler.start();
  probationScheduler.start();
  leaveCommencementScheduler.start();
  payrollStageEmailScheduler.start();
  disciplinaryTaskScheduler.start();
  supportWhatsAppScheduler.start();
  if (shouldAutoStartSnapshotScheduler()) {
    try {
      await snapshotScheduler.start();
      console.log("CHRIS workforce snapshot scheduler started.");
    } catch (error) {
      console.error("CHRIS workforce snapshot scheduler startup failed:", error);
    }
  }
  try {
    await payrollPeriodAutomationScheduler.start();
    console.log("CHRIS payroll/performance automation scheduler started.");
  } catch (error) {
    console.error("CHRIS payroll/performance automation scheduler startup failed:", error);
  }
  try {
    await annualCarryoverScheduler.start();
    console.log("CHRIS ZERMATT Annual Leave carryover scheduler started.");
  } catch (error) {
    console.error("CHRIS ZERMATT Annual Leave carryover scheduler startup failed:", error);
  }
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`CHRIS API received ${signal}; shutting down.`);
  snapshotScheduler.stop();
  celebrationScheduler.stop();
  performanceEvaluationScheduler.stop();
  probationScheduler.stop();
  leaveCommencementScheduler.stop();
  payrollStageEmailScheduler.stop();
  disciplinaryTaskScheduler.stop();
  annualCarryoverScheduler.stop();
  payrollPeriodAutomationScheduler.stop();
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

