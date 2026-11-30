import { describe, it, expect, beforeEach } from "vitest";
import { createMockPrisma } from "../helpers/mock-prisma";
import {
  cancelReservationForUser,
  getReservationForUser,
  issueBookByBarcodeForUser,
  listIssuesForUser,
  listReservationsForUser,
  reserveBookForUser,
  returnBookByBarcodeForUser,
} from "../../lib/services/library";
import {
  processDueDateReminders,
  processFineCalculations,
  processOverdueNotifications,
  processReservationExpiries,
} from "../../lib/automation/jobs";
import { getLibraryAnalytics } from "../../lib/services/analytics";
import { AuthorizationError } from "../../lib/rbac";
import { ConflictError } from "../../lib/errors";

describe("Library Integration Workflows", () => {
  let db: ReturnType<typeof createMockPrisma>;

  const student1 = { id: "u-stu-1", role: "STUDENT" as const };
  const student2 = { id: "u-stu-2", role: "STUDENT" as const };
  const librarian = { id: "u-lib-1", role: "LIBRARIAN" as const };
  const admin = { id: "u-adm-1", role: "ADMIN" as const };

  beforeEach(() => {
    db = createMockPrisma();
    db.state.users.set(student1.id, {
      id: student1.id,
      name: "Student One",
      email: "s1@msrit.edu",
      usn: "1MS22CS001",
      role: "STUDENT",
    });
    db.state.users.set(student2.id, {
      id: student2.id,
      name: "Student Two",
      email: "s2@msrit.edu",
      usn: "1MS22CS002",
      role: "STUDENT",
    });
    db.state.users.set(librarian.id, {
      id: librarian.id,
      name: "Librarian",
      email: "lib@msrit.edu",
      usn: null,
      role: "LIBRARIAN",
    });

    db.state.fineRules.set("default", {
      id: "default",
      perDayAmount: 5,
      gracePeriodDays: 2,
      maxFineCap: 500,
    });

    db.state.departments.set("dept-cse", { id: "dept-cse", code: "CSE" });
    db.state.semesters.set("sem-4", { id: "sem-4", number: 4 });

    db.state.books.set("book-1", {
      id: "book-1",
      title: "Operating System Concepts",
      author: "Silberschatz",
      totalCopies: 1,
      availableCopies: 1,
      departmentId: "dept-cse",
      semesterId: "sem-4",
    });

    db.state.bookCopies.set("copy-1", {
      id: "copy-1",
      bookId: "book-1",
      barcode: "RAMS-OS-001",
      status: "AVAILABLE",
    });
  });

  describe("Concurrent Reservation Handling & Duplicate Prevention", () => {
    it("allows only one student to claim the single available copy under simultaneous requests", async () => {
      const [res1, res2] = await Promise.allSettled([
        reserveBookForUser(db, student1, "book-1", { allowWaitlist: false }),
        reserveBookForUser(db, student2, "book-1", { allowWaitlist: false }),
      ]);

      const fulfilled = [res1, res2].filter((r) => r.status === "fulfilled");
      const rejected = [res1, res2].filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
        ConflictError
      );

      const book = db.state.books.get("book-1")!;
      const copy = db.state.bookCopies.get("copy-1")!;
      expect(book.availableCopies).toBe(0);
      expect(copy.status).toBe("RESERVED");
    });

    it("places second concurrent student on PENDING waitlist when allowWaitlist is true", async () => {
      const [r1, r2] = await Promise.all([
        reserveBookForUser(db, student1, "book-1"),
        reserveBookForUser(db, student2, "book-1"),
      ]);

      const statuses = [r1.status, r2.status].sort();
      expect(statuses).toEqual(["FULFILLED", "PENDING"]);
      expect(db.state.books.get("book-1")!.availableCopies).toBe(0);
    });

    it("prevents duplicate reservations by the same student", async () => {
      await reserveBookForUser(db, student1, "book-1");
      await expect(
        reserveBookForUser(db, student1, "book-1")
      ).rejects.toThrow(ConflictError);
    });

    it("prevents reserving a book the student already has issued", async () => {
      await issueBookByBarcodeForUser(db, librarian, "RAMS-OS-001", "1MS22CS001");
      await expect(
        reserveBookForUser(db, student1, "book-1")
      ).rejects.toThrow(ConflictError);
    });
  });

  describe("Issuing, Returning, and FIFO Waitlist Fulfillment", () => {
    it("issues a reserved copy to the holding student and fulfills next waiter on return", async () => {
      // Student 1 reserves available copy; Student 2 joins waitlist
      await reserveBookForUser(db, student1, "book-1");
      const waitRes = await reserveBookForUser(db, student2, "book-1");
      expect(waitRes.status).toBe("PENDING");

      // Another student cannot pick up Student 1's reserved copy
      await expect(
        issueBookByBarcodeForUser(db, librarian, "RAMS-OS-001", "1MS22CS002")
      ).rejects.toThrow(ConflictError);

      // Student 1 picks up the reserved copy
      const issued = await issueBookByBarcodeForUser(
        db,
        librarian,
        "RAMS-OS-001",
        "1MS22CS001"
      );
      expect(issued.success).toBe(true);
      expect(db.state.bookCopies.get("copy-1")!.status).toBe("ISSUED");

      // Returning the copy automatically assigns a 24h hold to Student 2
      const ret = await returnBookByBarcodeForUser(db, librarian, "RAMS-OS-001");
      expect(ret.notifiedUser).toBe(student2.id);
      expect(db.state.bookCopies.get("copy-1")!.status).toBe("RESERVED");
      expect(db.state.reservations.get(waitRes.reservationId)!.status).toBe(
        "FULFILLED"
      );
    });

    it("transfers hold when holding student cancels reservation", async () => {
      const hold = await reserveBookForUser(db, student1, "book-1");
      const wait = await reserveBookForUser(db, student2, "book-1");

      await cancelReservationForUser(db, student1, hold.reservationId);

      expect(db.state.reservations.get(hold.reservationId)!.status).toBe(
        "CANCELLED"
      );
      expect(db.state.reservations.get(wait.reservationId)!.status).toBe(
        "FULFILLED"
      );
      expect(db.state.bookCopies.get("copy-1")!.status).toBe("RESERVED");
    });
  });

  describe("Role-Based & Record-Level Access Control", () => {
    it("denies unauthenticated requests with 401", async () => {
      await expect(listReservationsForUser(db, null)).rejects.toThrow(
        AuthorizationError
      );
    });

    it("prevents Student 2 from reading or cancelling Student 1's reservation", async () => {
      const res = await reserveBookForUser(db, student1, "book-1");

      await expect(
        getReservationForUser(db, student2, res.reservationId)
      ).rejects.toThrow(AuthorizationError);

      await expect(
        cancelReservationForUser(db, student2, res.reservationId)
      ).rejects.toThrow(AuthorizationError);

      // Student 1's own scoped list sees only their reservation
      const s1List = await listReservationsForUser(db, student1);
      expect(s1List).toHaveLength(1);

      // Student 2's scoped list sees 0 reservations, and cannot query student1's userId
      const s2List = await listReservationsForUser(db, student2);
      expect(s2List).toHaveLength(0);
      await expect(
        listReservationsForUser(db, student2, student1.id)
      ).rejects.toThrow(AuthorizationError);

      // Librarian can read any reservation
      const libView = await getReservationForUser(
        db,
        librarian,
        res.reservationId
      );
      expect(libView.id).toBe(res.reservationId);
    });

    it("prevents students from issuing books, viewing others' issues, or reading analytics", async () => {
      await expect(
        issueBookByBarcodeForUser(db, student1, "RAMS-OS-001", "1MS22CS001")
      ).rejects.toThrow(AuthorizationError);

      await expect(
        listIssuesForUser(db, student2, student1.id)
      ).rejects.toThrow(AuthorizationError);

      await expect(getLibraryAnalytics(db, student1)).rejects.toThrow(
        AuthorizationError
      );

      const analytics = await getLibraryAnalytics(db, admin);
      expect(analytics.kpis.totalBooks).toBe(1);
    });
  });

  describe("Background Automation Jobs", () => {
    it("processes due reminders, overdue notices, fines, and reservation expiries", async () => {
      const now = new Date("2026-05-10T10:00:00Z");

      // 1. Reservation expiry + transfer to waitlist
      const hold = await reserveBookForUser(db, student1, "book-1");
      const wait = await reserveBookForUser(db, student2, "book-1");
      db.state.reservations.get(hold.reservationId)!.holdUntil = new Date(
        "2026-05-10T09:00:00Z"
      );

      const expirySummary = await processReservationExpiries(db, now);
      expect(expirySummary.processed).toBe(1);
      expect(db.state.reservations.get(hold.reservationId)!.status).toBe(
        "EXPIRED"
      );
      expect(db.state.reservations.get(wait.reservationId)!.status).toBe(
        "FULFILLED"
      );

      // 2. Due-date reminder (due in 1 day) and Overdue + Fine calculation (due 7 days ago)
      db.state.issueRecords.set("issue-due-soon", {
        id: "issue-due-soon",
        bookCopyId: "copy-1",
        userId: student1.id,
        issueDate: new Date("2026-04-27T10:00:00Z"),
        dueDate: new Date("2026-05-11T10:00:00Z"),
        returnDate: null,
        fineAmount: 0,
        fineStatus: null,
        renewedCount: 0,
        status: "ACTIVE",
      });

      db.state.issueRecords.set("issue-overdue", {
        id: "issue-overdue",
        bookCopyId: "copy-1",
        userId: student2.id,
        issueDate: new Date("2026-04-15T10:00:00Z"),
        dueDate: new Date("2026-05-03T10:00:00Z"), // 7 days late -> (7 - 2) * 5 = 25
        returnDate: null,
        fineAmount: 0,
        fineStatus: null,
        renewedCount: 0,
        status: "ACTIVE",
      });

      const dueRes = await processDueDateReminders(db, now);
      expect(dueRes.notified).toBe(1);

      const overdueRes = await processOverdueNotifications(db, now);
      expect(overdueRes.processed).toBe(1);
      expect(overdueRes.notified).toBe(1);

      const fineRes = await processFineCalculations(db, now);
      expect(fineRes.processed).toBe(1);
      expect(fineRes.notified).toBe(1);
      expect(db.state.issueRecords.get("issue-overdue")!.fineAmount).toBe(25);
    });
  });
});
