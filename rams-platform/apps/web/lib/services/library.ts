import { Prisma, type PrismaClient } from "@rams/database";
import {
  assertPermission,
  assertRecordAccess,
  scopeByUser,
  type UserContext,
} from "@/lib/rbac";
import { ConflictError, NotFoundError } from "@/lib/errors";
import { calculateFine, getNextReservationHoldExpiry } from "@/lib/automation/fines";

const MAX_TX_RETRIES = 3;

function isSerializationFailure(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "P2034"
  );
}

async function withSerializableRetry<T>(
  fn: () => Promise<T>,
  retries = MAX_TX_RETRIES
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      attempt++;
      if (isSerializationFailure(err) && attempt <= retries) {
        await new Promise((r) => setTimeout(r, 25 * attempt));
        continue;
      }
      throw err;
    }
  }
}

export interface ReserveResult {
  success: true;
  reservationId: string;
  status: "FULFILLED" | "PENDING";
  bookCopyId: string | null;
  holdUntil: Date | null;
}

/**
 * Reserves a book inside a Serializable transaction with atomic copy claiming
 * so two concurrent students cannot reserve the same available copy, and a
 * single user cannot create duplicate active reservations or reserve a book
 * they already have checked out.
 */
export async function reserveBookForUser(
  db: PrismaClient,
  actor: UserContext | null | undefined,
  bookId: string,
  options: { allowWaitlist?: boolean } = {}
): Promise<ReserveResult> {
  assertPermission(actor, "reserve", "Book");
  const allowWaitlist = options.allowWaitlist ?? true;

  return withSerializableRetry(() =>
    db.$transaction(
      async (tx) => {
        const book = await tx.book.findUnique({ where: { id: bookId } });
        if (!book) throw new NotFoundError("Book not found.");

        const existingReservation = await tx.reservation.findFirst({
          where: {
            bookId,
            userId: actor.id,
            status: { in: ["PENDING", "FULFILLED"] },
          },
        });
        if (existingReservation) {
          throw new ConflictError(
            "You already have an active reservation for this book."
          );
        }

        const existingIssue = await tx.issueRecord.findFirst({
          where: {
            userId: actor.id,
            status: { in: ["ACTIVE", "OVERDUE"] },
            bookCopy: { bookId },
          },
        });
        if (existingIssue) {
          throw new ConflictError(
            "You already have a copy of this book checked out."
          );
        }

        // Atomically claim an available copy if one exists
        const availableCopy = await tx.bookCopy.findFirst({
          where: { bookId, status: "AVAILABLE" },
          orderBy: { barcode: "asc" },
        });

        if (availableCopy) {
          const claimed = await tx.bookCopy.updateMany({
            where: { id: availableCopy.id, status: "AVAILABLE" },
            data: { status: "RESERVED" },
          });

          if (claimed.count === 0) {
            throw new ConflictError(
              "Copy was just reserved by another student. Please try again."
            );
          }

          await tx.book.update({
            where: { id: bookId },
            data: { availableCopies: { decrement: 1 } },
          });

          const now = new Date();
          const holdUntil = getNextReservationHoldExpiry(24);
          const reservation = await tx.reservation.create({
            data: {
              bookId,
              bookCopyId: availableCopy.id,
              userId: actor.id,
              status: "FULFILLED",
              notifiedAt: now,
              holdUntil,
            },
          });

          await tx.notification.create({
            data: {
              userId: actor.id,
              type: "RESERVATION_AVAILABLE",
              message: `"${book.title}" (Copy ${availableCopy.barcode}) is reserved for you until ${holdUntil.toLocaleString()}.`,
            },
          });

          await tx.auditLog.create({
            data: {
              actorId: actor.id,
              action: "RESERVE_BOOK_HOLD",
              entityType: "Reservation",
              entityId: reservation.id,
              metadata: { bookId, bookCopyId: availableCopy.id },
            },
          });

          return {
            success: true,
            reservationId: reservation.id,
            status: "FULFILLED",
            bookCopyId: availableCopy.id,
            holdUntil,
          };
        }

        if (!allowWaitlist) {
          throw new ConflictError(
            "No available copies left to reserve for this book."
          );
        }

        // No available copy: join the FIFO waitlist
        const reservation = await tx.reservation.create({
          data: { bookId, userId: actor.id, status: "PENDING" },
        });

        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            action: "RESERVE_BOOK_WAITLIST",
            entityType: "Reservation",
            entityId: reservation.id,
            metadata: { bookId },
          },
        });

        return {
          success: true,
          reservationId: reservation.id,
          status: "PENDING",
          bookCopyId: null,
          holdUntil: null,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    )
  );
}

/**
 * Cancels a reservation with record-level ownership verification.
 * If the cancelled reservation held a copy, transfers the hold to the next
 * pending waitlist student or releases the copy back to AVAILABLE.
 */
export async function cancelReservationForUser(
  db: PrismaClient,
  actor: UserContext | null | undefined,
  reservationId: string
) {
  assertPermission(actor, "update", "Reservation");

  return withSerializableRetry(() =>
    db.$transaction(
      async (tx) => {
        const reservation = await tx.reservation.findUnique({
          where: { id: reservationId },
          include: { book: true },
        });
        if (!reservation) throw new NotFoundError("Reservation not found.");

        assertRecordAccess(actor, "Reservation", reservation.userId);

        if (
          reservation.status === "CANCELLED" ||
          reservation.status === "EXPIRED"
        ) {
          throw new ConflictError("Reservation is already closed.");
        }

        await tx.reservation.update({
          where: { id: reservationId },
          data: { status: "CANCELLED" },
        });

        if (reservation.status === "FULFILLED" && reservation.bookCopyId) {
          const nextWaiter = await tx.reservation.findFirst({
            where: { bookId: reservation.bookId, status: "PENDING" },
            orderBy: { requestedAt: "asc" },
          });

          if (nextWaiter) {
            const now = new Date();
            const holdUntil = getNextReservationHoldExpiry(24);
            await tx.reservation.update({
              where: { id: nextWaiter.id },
              data: {
                status: "FULFILLED",
                bookCopyId: reservation.bookCopyId,
                notifiedAt: now,
                holdUntil,
              },
            });
            await tx.notification.create({
              data: {
                userId: nextWaiter.userId,
                type: "RESERVATION_AVAILABLE",
                message: `"${reservation.book.title}" is now available! Pick up within 24 hours.`,
              },
            });
          } else {
            await tx.bookCopy.update({
              where: { id: reservation.bookCopyId },
              data: { status: "AVAILABLE" },
            });
            await tx.book.update({
              where: { id: reservation.bookId },
              data: { availableCopies: { increment: 1 } },
            });
          }
        }

        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            action: "CANCEL_RESERVATION",
            entityType: "Reservation",
            entityId: reservationId,
          },
        });

        return { success: true };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    )
  );
}

export async function getReservationForUser(
  db: PrismaClient,
  actor: UserContext | null | undefined,
  reservationId: string
) {
  assertPermission(actor, "read", "Reservation");
  const reservation = await db.reservation.findUnique({
    where: { id: reservationId },
    include: { book: true, bookCopy: true },
  });
  if (!reservation) throw new NotFoundError("Reservation not found.");
  assertRecordAccess(actor, "Reservation", reservation.userId);
  return reservation;
}

export async function listReservationsForUser(
  db: PrismaClient,
  actor: UserContext | null | undefined,
  requestedUserId?: string
) {
  assertPermission(actor, "read", "Reservation");
  const scope = scopeByUser(actor);
  if (requestedUserId && scope.userId && requestedUserId !== scope.userId) {
    assertRecordAccess(actor, "Reservation", requestedUserId);
  }
  const where = scope.userId
    ? { userId: scope.userId }
    : requestedUserId
      ? { userId: requestedUserId }
      : {};

  return db.reservation.findMany({
    where,
    include: { book: true, bookCopy: true },
    orderBy: { requestedAt: "desc" },
  });
}

export async function listIssuesForUser(
  db: PrismaClient,
  actor: UserContext | null | undefined,
  requestedUserId?: string
) {
  assertPermission(actor, "read", "IssueRecord");
  const scope = scopeByUser(actor);
  if (requestedUserId && scope.userId && requestedUserId !== scope.userId) {
    assertRecordAccess(actor, "IssueRecord", requestedUserId);
  }
  const where = scope.userId
    ? { userId: scope.userId }
    : requestedUserId
      ? { userId: requestedUserId }
      : {};

  return db.issueRecord.findMany({
    where,
    include: { bookCopy: { include: { book: true } } },
    orderBy: { issueDate: "desc" },
  });
}

/**
 * Issues a book copy by barcode inside a Serializable transaction.
 * Supports issuing AVAILABLE copies or RESERVED copies held by the target user.
 */
export async function issueBookByBarcodeForUser(
  db: PrismaClient,
  actor: UserContext | null | undefined,
  barcode: string,
  userIdentifier: string
) {
  assertPermission(actor, "issue", "Book");

  return withSerializableRetry(() =>
    db.$transaction(
      async (tx) => {
        const copy = await tx.bookCopy.findUnique({
          where: { barcode },
          include: { book: true },
        });
        if (!copy) throw new NotFoundError("Book copy not found.");

        const user = await tx.user.findFirst({
          where: { OR: [{ usn: userIdentifier }, { email: userIdentifier }] },
        });
        if (!user) throw new NotFoundError("User not found.");

        if (copy.status === "RESERVED") {
          const activeHold = await tx.reservation.findFirst({
            where: {
              bookCopyId: copy.id,
              userId: user.id,
              status: "FULFILLED",
              OR: [{ holdUntil: null }, { holdUntil: { gt: new Date() } }],
            },
          });
          if (!activeHold) {
            throw new ConflictError(
              "Copy is reserved for another student."
            );
          }
          // Clear holdUntil now that the reserved copy is picked up
          await tx.reservation.update({
            where: { id: activeHold.id },
            data: { holdUntil: null },
          });
        } else if (copy.status === "AVAILABLE") {
          await tx.book.update({
            where: { id: copy.bookId },
            data: { availableCopies: { decrement: 1 } },
          });
        } else {
          throw new ConflictError(`Copy is not available (status: ${copy.status}).`);
        }

        const updatedCopy = await tx.bookCopy.updateMany({
          where: { id: copy.id, status: copy.status },
          data: { status: "ISSUED" },
        });
        if (updatedCopy.count === 0) {
          throw new ConflictError("Copy status changed concurrently. Retry.");
        }

        const dueDate = new Date();
        dueDate.setDate(dueDate.getDate() + 14);

        const issue = await tx.issueRecord.create({
          data: {
            bookCopyId: copy.id,
            userId: user.id,
            dueDate,
            status: "ACTIVE",
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            action: "ISSUE_BOOK",
            entityType: "IssueRecord",
            entityId: issue.id,
            metadata: { barcode, borrowerId: user.id },
          },
        });

        return {
          success: true as const,
          issueId: issue.id,
          dueDate: dueDate.toISOString(),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    )
  );
}

/**
 * Returns a book copy by barcode, calculates any overdue fine, and
 * automatically holds the copy for the next FIFO waitlist reservation if one exists.
 */
export async function returnBookByBarcodeForUser(
  db: PrismaClient,
  actor: UserContext | null | undefined,
  barcode: string
) {
  assertPermission(actor, "issue", "Book");

  return withSerializableRetry(() =>
    db.$transaction(
      async (tx) => {
        const copy = await tx.bookCopy.findUnique({
          where: { barcode },
          include: {
            issueRecords: {
              where: { status: { in: ["ACTIVE", "OVERDUE"] } },
              take: 1,
            },
            book: true,
          },
        });
        if (!copy) throw new NotFoundError("Book copy not found.");

        const activeIssue = copy.issueRecords[0];
        if (!activeIssue) {
          throw new ConflictError("No active issue for this copy.");
        }

        const now = new Date();
        const rule = await tx.fineRule.findFirst();
        const fine = rule
          ? calculateFine(activeIssue.dueDate, now, rule)
          : 0;

        await tx.issueRecord.update({
          where: { id: activeIssue.id },
          data: {
            status: "RETURNED",
            returnDate: now,
            fineAmount: fine,
            fineStatus: fine > 0 ? "UNPAID" : activeIssue.fineStatus,
          },
        });

        const nextReservation = await tx.reservation.findFirst({
          where: { bookId: copy.bookId, status: "PENDING" },
          orderBy: { requestedAt: "asc" },
        });

        if (nextReservation) {
          const holdUntil = getNextReservationHoldExpiry(24);
          await tx.bookCopy.update({
            where: { id: copy.id },
            data: { status: "RESERVED" },
          });
          await tx.reservation.update({
            where: { id: nextReservation.id },
            data: {
              status: "FULFILLED",
              bookCopyId: copy.id,
              notifiedAt: now,
              holdUntil,
            },
          });
          await tx.notification.create({
            data: {
              userId: nextReservation.userId,
              type: "RESERVATION_AVAILABLE",
              message: `"${copy.book.title}" is available! Pick up within 24 hours.`,
            },
          });
        } else {
          await tx.bookCopy.update({
            where: { id: copy.id },
            data: { status: "AVAILABLE" },
          });
          await tx.book.update({
            where: { id: copy.bookId },
            data: { availableCopies: { increment: 1 } },
          });
        }

        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            action: "RETURN_BOOK",
            entityType: "IssueRecord",
            entityId: activeIssue.id,
            metadata: {
              barcode,
              fine,
              notifiedUser: nextReservation?.userId ?? null,
            },
          },
        });

        return {
          success: true as const,
          fineAmount: fine,
          notifiedUser: nextReservation?.userId ?? null,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    )
  );
}
