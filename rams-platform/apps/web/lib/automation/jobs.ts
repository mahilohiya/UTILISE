import { Prisma, type PrismaClient } from "@rams/database";
import { calculateFine, getNextReservationHoldExpiry } from "./fines";

const MS_PER_DAY = 86_400_000;

export interface JobRunSummary {
  job: string;
  processed: number;
  notified: number;
  timestamp: string;
}

/**
 * Sends due-date reminders for ACTIVE issues due within the next 48 hours.
 * Deduplicates so a user is not notified more than once per 24 hours for the same book.
 */
export async function processDueDateReminders(
  db: PrismaClient,
  now = new Date()
): Promise<JobRunSummary> {
  const twoDaysFromNow = new Date(now.getTime() + 2 * MS_PER_DAY);
  const oneDayAgo = new Date(now.getTime() - MS_PER_DAY);

  const dueSoonIssues = await db.issueRecord.findMany({
    where: {
      status: "ACTIVE",
      returnDate: null,
      dueDate: { gt: now, lte: twoDaysFromNow },
    },
    include: { bookCopy: { include: { book: true } } },
  });

  let notified = 0;
  for (const issue of dueSoonIssues) {
    const message = `Due soon: "${issue.bookCopy.book.title}" is due on ${issue.dueDate.toISOString().slice(0, 10)}.`;
    const recent = await db.notification.findFirst({
      where: {
        userId: issue.userId,
        type: "DUE_SOON_REMINDER",
        message,
        createdAt: { gte: oneDayAgo },
      },
    });
    if (!recent) {
      await db.notification.create({
        data: { userId: issue.userId, type: "DUE_SOON_REMINDER", message },
      });
      notified++;
    }
  }

  return {
    job: "due-date-reminders",
    processed: dueSoonIssues.length,
    notified,
    timestamp: now.toISOString(),
  };
}

/**
 * Marks past-due ACTIVE issues as OVERDUE and sends deduplicated overdue notifications.
 */
export async function processOverdueNotifications(
  db: PrismaClient,
  now = new Date()
): Promise<JobRunSummary> {
  const oneDayAgo = new Date(now.getTime() - MS_PER_DAY);

  const overdueIssues = await db.issueRecord.findMany({
    where: {
      status: { in: ["ACTIVE", "OVERDUE"] },
      returnDate: null,
      dueDate: { lt: now },
    },
    include: { bookCopy: { include: { book: true } } },
  });

  let notified = 0;
  for (const issue of overdueIssues) {
    if (issue.status === "ACTIVE") {
      await db.issueRecord.update({
        where: { id: issue.id },
        data: { status: "OVERDUE" },
      });
    }

    const message = `Overdue: "${issue.bookCopy.book.title}" was due on ${issue.dueDate.toISOString().slice(0, 10)}. Please return it immediately.`;
    const recent = await db.notification.findFirst({
      where: {
        userId: issue.userId,
        type: "OVERDUE_REMINDER",
        message,
        createdAt: { gte: oneDayAgo },
      },
    });
    if (!recent) {
      await db.notification.create({
        data: { userId: issue.userId, type: "OVERDUE_REMINDER", message },
      });
      notified++;
    }
  }

  return {
    job: "overdue-notifications",
    processed: overdueIssues.length,
    notified,
    timestamp: now.toISOString(),
  };
}

/**
 * Expires FULFILLED reservations whose 24-hour pickup hold has elapsed,
 * and either transfers the held copy to the next PENDING waitlist student
 * or releases the copy back to AVAILABLE.
 */
export async function processReservationExpiries(
  db: PrismaClient,
  now = new Date()
): Promise<JobRunSummary> {
  const expiredHolds = await db.reservation.findMany({
    where: {
      status: "FULFILLED",
      holdUntil: { not: null, lt: now },
    },
    include: { book: true },
  });

  let notified = 0;
  for (const hold of expiredHolds) {
    await db.$transaction(
      async (tx) => {
        const updated = await tx.reservation.updateMany({
          where: { id: hold.id, status: "FULFILLED" },
          data: { status: "EXPIRED" },
        });
        if (updated.count === 0) return;

        await tx.notification.create({
          data: {
            userId: hold.userId,
            type: "RESERVATION_EXPIRED",
            message: `Your 24-hour pickup hold for "${hold.book.title}" has expired.`,
          },
        });
        notified++;

        if (hold.bookCopyId) {
          const nextWaiter = await tx.reservation.findFirst({
            where: { bookId: hold.bookId, status: "PENDING" },
            orderBy: { requestedAt: "asc" },
          });

          if (nextWaiter) {
            const nextHoldUntil = getNextReservationHoldExpiry(24);
            await tx.reservation.update({
              where: { id: nextWaiter.id },
              data: {
                status: "FULFILLED",
                bookCopyId: hold.bookCopyId,
                notifiedAt: now,
                holdUntil: nextHoldUntil,
              },
            });
            await tx.notification.create({
              data: {
                userId: nextWaiter.userId,
                type: "RESERVATION_AVAILABLE",
                message: `"${hold.book.title}" is available! Pick up within 24 hours.`,
              },
            });
            notified++;
          } else {
            await tx.bookCopy.update({
              where: { id: hold.bookCopyId },
              data: { status: "AVAILABLE" },
            });
            await tx.book.update({
              where: { id: hold.bookId },
              data: { availableCopies: { increment: 1 } },
            });
          }
        }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );
  }

  return {
    job: "reservation-expiry",
    processed: expiredHolds.length,
    notified,
    timestamp: now.toISOString(),
  };
}

/**
 * Calculates fines for all unreturned overdue issues using the configured FineRule,
 * updating fineAmount/status and notifying users when their fine increases.
 */
export async function processFineCalculations(
  db: PrismaClient,
  now = new Date()
): Promise<JobRunSummary> {
  const rule = await db.fineRule.findFirst();
  if (!rule) {
    throw new Error("Fine rule not configured.");
  }

  const overdue = await db.issueRecord.findMany({
    where: {
      status: { in: ["ACTIVE", "OVERDUE"] },
      returnDate: null,
      dueDate: { lt: now },
    },
    include: { bookCopy: { include: { book: true } } },
  });

  let notified = 0;
  for (const issue of overdue) {
    const fine = calculateFine(issue.dueDate, now, rule);
    const fineChanged = fine !== issue.fineAmount;

    await db.issueRecord.update({
      where: { id: issue.id },
      data: {
        fineAmount: fine,
        fineStatus: fine > 0 ? "UNPAID" : issue.fineStatus,
        status: "OVERDUE",
      },
    });

    if (fine > 0 && fineChanged) {
      await db.notification.create({
        data: {
          userId: issue.userId,
          type: "FINE_CALCULATED",
          message: `Fine updated for "${issue.bookCopy.book.title}": ₹${fine}`,
        },
      });
      notified++;
    }
  }

  return {
    job: "fine-processing",
    processed: overdue.length,
    notified,
    timestamp: now.toISOString(),
  };
}
