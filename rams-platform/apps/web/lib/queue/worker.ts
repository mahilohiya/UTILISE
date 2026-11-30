import { Worker, type Job } from "bullmq";
import { prisma } from "@/lib/db";
import {
  processDueDateReminders,
  processFineCalculations,
  processOverdueNotifications,
  processReservationExpiries,
  type JobRunSummary,
} from "@/lib/automation/jobs";
import { getRedisConnection } from "./connection";
import {
  AUTOMATION_QUEUE_NAME,
  type AutomationJobName,
} from "./queues";

export async function dispatchAutomationJob(
  name: AutomationJobName
): Promise<JobRunSummary> {
  switch (name) {
    case "due-date-reminders":
      return processDueDateReminders(prisma);
    case "overdue-notifications":
      return processOverdueNotifications(prisma);
    case "reservation-expiry":
      return processReservationExpiries(prisma);
    case "fine-processing":
      return processFineCalculations(prisma);
  }
}

export function startAutomationWorker(): Worker {
  const worker = new Worker(
    AUTOMATION_QUEUE_NAME,
    async (job: Job) => {
      return dispatchAutomationJob(job.name as AutomationJobName);
    },
    {
      connection: getRedisConnection(),
      concurrency: 4,
    }
  );

  worker.on("completed", (job, result) => {
    console.log(`[BullMQ] Job ${job.name} (${job.id}) completed:`, result);
  });

  worker.on("failed", (job, err) => {
    console.error(`[BullMQ] Job ${job?.name} (${job?.id}) failed:`, err);
  });

  return worker;
}
