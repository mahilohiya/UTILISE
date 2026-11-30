import { Queue } from "bullmq";
import { getRedisConnection } from "./connection";

export const AUTOMATION_QUEUE_NAME = "library-automation";

export type AutomationJobName =
  | "due-date-reminders"
  | "overdue-notifications"
  | "reservation-expiry"
  | "fine-processing";

let automationQueue: Queue | null = null;

export function getAutomationQueue(): Queue {
  if (!automationQueue) {
    automationQueue = new Queue(AUTOMATION_QUEUE_NAME, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    });
  }
  return automationQueue;
}

export async function scheduleRecurringAutomationJobs() {
  const queue = getAutomationQueue();
  await Promise.all([
    queue.upsertJobScheduler(
      "due-date-reminders-daily",
      { pattern: "0 8 * * *" },
      { name: "due-date-reminders", data: {} }
    ),
    queue.upsertJobScheduler(
      "overdue-notifications-daily",
      { pattern: "0 9 * * *" },
      { name: "overdue-notifications", data: {} }
    ),
    queue.upsertJobScheduler(
      "reservation-expiry-hourly",
      { pattern: "0 * * * *" },
      { name: "reservation-expiry", data: {} }
    ),
    queue.upsertJobScheduler(
      "fine-processing-daily",
      { pattern: "5 0 * * *" },
      { name: "fine-processing", data: {} }
    ),
  ]);
}

export async function enqueueAutomationJob(jobName: AutomationJobName) {
  const queue = getAutomationQueue();
  return queue.add(jobName, { triggeredAt: new Date().toISOString() });
}
