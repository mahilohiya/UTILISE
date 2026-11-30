import { scheduleRecurringAutomationJobs } from "../lib/queue/queues";
import { startAutomationWorker } from "../lib/queue/worker";

async function main() {
  console.log("[RAMS Worker] Starting BullMQ library automation worker...");
  await scheduleRecurringAutomationJobs();
  const worker = startAutomationWorker();

  const shutdown = async () => {
    console.log("[RAMS Worker] Shutting down...");
    await worker.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[RAMS Worker] Fatal error:", err);
  process.exit(1);
});
