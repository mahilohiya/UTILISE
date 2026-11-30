"use server";

import { auth } from "@/auth";
import { assertPermission } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { revalidatePath } from "next/cache";
import {
  cancelReservationForUser,
  issueBookByBarcodeForUser,
  reserveBookForUser,
  returnBookByBarcodeForUser,
} from "@/lib/services/library";
import { processFineCalculations } from "@/lib/automation/jobs";

export async function reserveBook(bookId: string) {
  const session = await auth();
  const res = await reserveBookForUser(prisma, session?.user, bookId);
  revalidatePath("/catalog");
  revalidatePath("/dashboard/student");
  return res;
}

export async function cancelReservation(reservationId: string) {
  const session = await auth();
  const res = await cancelReservationForUser(
    prisma,
    session?.user,
    reservationId
  );
  revalidatePath("/dashboard/student");
  return res;
}

export async function issueBookByBarcode(barcode: string, userUsn: string) {
  const session = await auth();
  const res = await issueBookByBarcodeForUser(
    prisma,
    session?.user,
    barcode,
    userUsn
  );
  revalidatePath("/dashboard/librarian");
  return res;
}

export async function returnBookByBarcode(barcode: string) {
  const session = await auth();
  const res = await returnBookByBarcodeForUser(prisma, session?.user, barcode);
  revalidatePath("/dashboard/librarian");
  revalidatePath("/dashboard/student");
  return res;
}

export async function sendOverdueReminder(issueRecordId: string) {
  const session = await auth();
  assertPermission(session?.user, "update", "IssueRecord");

  const issue = await prisma.issueRecord.findUnique({
    where: { id: issueRecordId },
    include: { bookCopy: { include: { book: true } }, user: true },
  });
  if (!issue) throw new Error("Issue record not found.");

  await prisma.notification.create({
    data: {
      userId: issue.userId,
      type: "OVERDUE_REMINDER",
      message: `Reminder: "${issue.bookCopy.book.title}" is overdue. Please return or renew.`,
    },
  });

  return { success: true };
}

export async function logDigitalAccess(bookId: string) {
  const session = await auth();
  if (!session?.user) throw new Error("Unauthorized");

  await prisma.digitalAccessLog.create({
    data: { userId: session.user.id, bookId },
  });

  return { success: true };
}

export async function markNotificationsRead() {
  const session = await auth();
  if (!session?.user) throw new Error("Unauthorized");

  await prisma.notification.updateMany({
    where: { userId: session.user.id, read: false },
    data: { read: true },
  });

  revalidatePath("/dashboard/student/notifications");
  return { success: true };
}

export async function runFineCalculationJob(): Promise<void> {
  const session = await auth();
  assertPermission(session?.user, "read", "AuditLog");

  await processFineCalculations(prisma);
  revalidatePath("/dashboard/admin");
}
