import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import { assertPermission } from "@/lib/rbac";
import { handleApiError } from "@/lib/api-error";
import { enqueueAutomationJob } from "@/lib/queue/queues";
import { dispatchAutomationJob } from "@/lib/queue/worker";

const runJobSchema = z.object({
  job: z.enum([
    "due-date-reminders",
    "overdue-notifications",
    "reservation-expiry",
    "fine-processing",
  ]),
  mode: z.enum(["queue", "sync"]).default("queue"),
});

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    assertPermission(session?.user, "read", "AuditLog");

    const body = await req.json();
    const parsed = runJobSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid job request", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    if (parsed.data.mode === "sync") {
      const summary = await dispatchAutomationJob(parsed.data.job);
      return NextResponse.json({ mode: "sync", summary });
    }

    const queued = await enqueueAutomationJob(parsed.data.job);
    return NextResponse.json(
      { mode: "queue", jobId: queued.id, name: queued.name },
      { status: 202 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
