import { describe, it, expect, beforeAll } from "vitest";
import { createMockPrisma } from "../helpers/mock-prisma";
import { reserveBookForUser } from "../../lib/services/library";
import { getLibraryAnalytics } from "../../lib/services/analytics";
import { processFineCalculations } from "../../lib/automation/jobs";

describe("Performance & Scale Benchmarks (Large Dataset)", () => {
  const db = createMockPrisma();
  const admin = { id: "u-admin", role: "ADMIN" as const };

  beforeAll(() => {
    db.state.fineRules.set("default", {
      id: "default",
      perDayAmount: 5,
      gracePeriodDays: 2,
      maxFineCap: 500,
    });

    for (let s = 1; s <= 8; s++) {
      db.state.semesters.set(`sem-${s}`, { id: `sem-${s}`, number: s });
    }
    db.state.departments.set("dept-cse", { id: "dept-cse", code: "CSE" });

    // Seed 500 students
    for (let i = 0; i < 500; i++) {
      db.state.users.set(`stu-${i}`, {
        id: `stu-${i}`,
        name: `Student ${i}`,
        email: `stu${i}@msrit.edu`,
        usn: `1MS22CS${String(i).padStart(3, "0")}`,
        role: "STUDENT",
      });
    }

    // Seed 1,000 books and 3,000 copies
    for (let b = 0; b < 1000; b++) {
      const semNum = (b % 8) + 1;
      db.state.books.set(`book-${b}`, {
        id: `book-${b}`,
        title: `Engineering Textbook #${b}`,
        author: `Author ${b % 50}`,
        totalCopies: 3,
        availableCopies: 3,
        departmentId: "dept-cse",
        semesterId: `sem-${semNum}`,
      });

      for (let c = 0; c < 3; c++) {
        db.state.bookCopies.set(`copy-${b}-${c}`, {
          id: `copy-${b}-${c}`,
          bookId: `book-${b}`,
          barcode: `RAMS-${b}-${c}`,
          status: "AVAILABLE",
        });
      }
    }

    // Seed 2,500 issue records across books 1..999 (leaving book-0 clean for concurrency race)
    const now = Date.now();
    for (let i = 0; i < 2500; i++) {
      const bookIdx = (i % 999) + 1;
      const stuIdx = i % 500;
      const isReturned = i % 3 === 0;
      const isOverdue = !isReturned && i % 5 === 0;
      db.state.issueRecords.set(`issue-${i}`, {
        id: `issue-${i}`,
        bookCopyId: `copy-${bookIdx}-0`,
        userId: `stu-${stuIdx}`,
        issueDate: new Date(now - 20 * 86_400_000),
        dueDate: new Date(now + (isOverdue ? -5 : 7) * 86_400_000),
        returnDate: isReturned ? new Date(now - 2 * 86_400_000) : null,
        fineAmount: 0,
        fineStatus: null,
        renewedCount: 0,
        status: isReturned ? "RETURNED" : "ACTIVE",
      });
    }
  });

  it("computes full library analytics across 1,000 books and 2,500 issues within 500ms", async () => {
    const start = performance.now();
    const analytics = await getLibraryAnalytics(db, admin);
    const elapsedMs = performance.now() - start;

    expect(analytics.kpis.totalBooks).toBe(1000);
    expect(analytics.kpis.totalCopies).toBe(3000);
    expect(analytics.mostBorrowedBooks).toHaveLength(8);
    expect(analytics.semesterDemand).toHaveLength(8);
    expect(elapsedMs).toBeLessThan(500);
  });

  it("handles 50 concurrent reservations on a hot book without overselling copies", async () => {
    const students = Array.from({ length: 50 }, (_, i) => ({
      id: `stu-${i}`,
      role: "STUDENT" as const,
    }));

    const start = performance.now();
    const results = await Promise.all(
      students.map((stu) => reserveBookForUser(db, stu, "book-0"))
    );
    const elapsedMs = performance.now() - start;

    const fulfilled = results.filter((r) => r.status === "FULFILLED");
    const waitlisted = results.filter((r) => r.status === "PENDING");

    expect(fulfilled).toHaveLength(3); // Exactly the 3 available copies
    expect(waitlisted).toHaveLength(47);
    expect(db.state.books.get("book-0")!.availableCopies).toBe(0);
    expect(elapsedMs).toBeLessThan(1000);
  });

  it("processes overdue fines across 2,500 issue records within 500ms", async () => {
    const start = performance.now();
    const summary = await processFineCalculations(db);
    const elapsedMs = performance.now() - start;

    expect(summary.processed).toBeGreaterThan(0);
    expect(elapsedMs).toBeLessThan(500);
  });
});
