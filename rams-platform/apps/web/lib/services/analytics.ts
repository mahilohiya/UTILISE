import type { PrismaClient } from "@rams/database";
import { assertPermission, type UserContext } from "@/lib/rbac";

export interface MostBorrowedBook {
  bookId: string;
  title: string;
  author: string;
  departmentCode: string;
  borrowCount: number;
  availableCopies: number;
  totalCopies: number;
}

export interface SemesterDemand {
  semester: string;
  semesterNumber: number;
  issues: number;
  reservations: number;
  totalDemand: number;
}

export interface BorrowingTrendPoint {
  month: string;
  issued: number;
  returned: number;
}

export interface LowStockBook {
  bookId: string;
  title: string;
  author: string;
  availableCopies: number;
  totalCopies: number;
  pendingReservations: number;
}

export interface ProcurementSuggestion {
  bookId: string | null;
  title: string;
  author: string;
  reason: string;
  demandScore: number;
  recommendedCopies: number;
}

export interface AnalyticsSummary {
  kpis: {
    totalBooks: number;
    totalCopies: number;
    totalStudents: number;
    activeIssues: number;
    overdueIssues: number;
    pendingReservations: number;
    unpaidFines: number;
  };
  mostBorrowedBooks: MostBorrowedBook[];
  semesterDemand: SemesterDemand[];
  borrowingTrends: BorrowingTrendPoint[];
  lowStockBooks: LowStockBook[];
  procurementSuggestions: ProcurementSuggestion[];
}

export function computeProcurementSuggestions(
  books: {
    id: string;
    title: string;
    author: string;
    totalCopies: number;
    availableCopies: number;
    pendingReservations: number;
    recentBorrows: number;
  }[],
  bookRequests: {
    title: string;
    author: string | null;
    count: number;
  }[]
): ProcurementSuggestion[] {
  const suggestions: ProcurementSuggestion[] = [];

  for (const b of books) {
    const demandScore =
      b.pendingReservations * 3 +
      b.recentBorrows +
      (b.availableCopies === 0 ? 4 : 0);

    if (b.availableCopies <= 1 && demandScore >= 4) {
      const recommendedCopies = Math.max(
        2,
        Math.min(10, Math.ceil(b.pendingReservations * 1.5) + 1)
      );
      suggestions.push({
        bookId: b.id,
        title: b.title,
        author: b.author,
        reason: `${b.pendingReservations} pending reservations, ${b.availableCopies}/${b.totalCopies} copies available`,
        demandScore,
        recommendedCopies,
      });
    }
  }

  for (const req of bookRequests) {
    if (req.count >= 1) {
      suggestions.push({
        bookId: null,
        title: req.title,
        author: req.author ?? "Unknown",
        reason: `${req.count} student/faculty acquisition request(s)`,
        demandScore: req.count * 3,
        recommendedCopies: Math.max(2, req.count),
      });
    }
  }

  return suggestions.sort((a, b) => b.demandScore - a.demandScore).slice(0, 10);
}

export async function getLibraryAnalytics(
  db: PrismaClient,
  actor: UserContext | null | undefined
): Promise<AnalyticsSummary> {
  assertPermission(actor, "read", "Analytics");

  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 5);
  sixMonthsAgo.setDate(1);
  sixMonthsAgo.setHours(0, 0, 0, 0);

  const [
    bookAgg,
    totalStudents,
    activeIssues,
    overdueIssues,
    pendingReservations,
    finesAgg,
    allBooks,
    recentIssues,
    allReservations,
    pendingRequests,
  ] = await Promise.all([
    db.book.aggregate({ _sum: { totalCopies: true }, _count: true }),
    db.user.count({ where: { role: "STUDENT" } }),
    db.issueRecord.count({ where: { status: { in: ["ACTIVE", "OVERDUE"] } } }),
    db.issueRecord.count({ where: { status: "OVERDUE" } }),
    db.reservation.count({ where: { status: "PENDING" } }),
    db.issueRecord.aggregate({
      where: { fineStatus: "UNPAID" },
      _sum: { fineAmount: true },
    }),
    db.book.findMany({
      include: {
        department: { select: { code: true } },
        semester: { select: { number: true } },
        copies: {
          select: {
            id: true,
            _count: { select: { issueRecords: true } },
          },
        },
        _count: {
          select: {
            reservations: { where: { status: "PENDING" } },
          },
        },
      },
    }),
    db.issueRecord.findMany({
      where: { issueDate: { gte: sixMonthsAgo } },
      select: {
        issueDate: true,
        returnDate: true,
        bookCopy: {
          select: {
            book: {
              select: {
                id: true,
                semester: { select: { number: true } },
              },
            },
          },
        },
      },
    }),
    db.reservation.findMany({
      select: {
        book: { select: { semester: { select: { number: true } } } },
      },
    }),
    db.bookRequest.findMany({
      where: { status: { in: ["PENDING", "APPROVED"] } },
      select: { title: true, author: true },
    }),
  ]);

  // 1. Most-borrowed books
  const bookStats = allBooks.map((b) => {
    const borrowCount = b.copies.reduce(
      (sum, c) => sum + c._count.issueRecords,
      0
    );
    return {
      bookId: b.id,
      title: b.title,
      author: b.author,
      departmentCode: b.department?.code ?? "GEN",
      borrowCount,
      availableCopies: b.availableCopies,
      totalCopies: b.totalCopies,
      pendingReservations: b._count.reservations,
    };
  });

  const mostBorrowedBooks: MostBorrowedBook[] = [...bookStats]
    .sort((a, b) => b.borrowCount - a.borrowCount)
    .slice(0, 8)
    .map(({ pendingReservations: _p, ...rest }) => rest);

  // 2. Semester-wise demand (Semesters 1-8)
  const semMap = new Map<number, { issues: number; reservations: number }>();
  for (let s = 1; s <= 8; s++) semMap.set(s, { issues: 0, reservations: 0 });

  for (const issue of recentIssues) {
    const semNum = issue.bookCopy.book.semester?.number;
    if (semNum && semMap.has(semNum)) {
      semMap.get(semNum)!.issues += 1;
    }
  }
  for (const res of allReservations) {
    const semNum = res.book.semester?.number;
    if (semNum && semMap.has(semNum)) {
      semMap.get(semNum)!.reservations += 1;
    }
  }

  const semesterDemand: SemesterDemand[] = Array.from(semMap.entries()).map(
    ([num, counts]) => ({
      semester: `Sem ${num}`,
      semesterNumber: num,
      issues: counts.issues,
      reservations: counts.reservations,
      totalDemand: counts.issues + counts.reservations,
    })
  );

  // 3. Borrowing trends (6-month window)
  const monthBuckets = new Map<string, { issued: number; returned: number }>();
  for (let i = 5; i >= 0; i--) {
    const d = new Date();
    d.setMonth(d.getMonth() - i);
    const key = d.toISOString().slice(0, 7); // YYYY-MM
    monthBuckets.set(key, { issued: 0, returned: 0 });
  }
  for (const issue of recentIssues) {
    const issueKey = issue.issueDate.toISOString().slice(0, 7);
    if (monthBuckets.has(issueKey)) {
      monthBuckets.get(issueKey)!.issued += 1;
    }
    if (issue.returnDate) {
      const retKey = issue.returnDate.toISOString().slice(0, 7);
      if (monthBuckets.has(retKey)) {
        monthBuckets.get(retKey)!.returned += 1;
      }
    }
  }
  const borrowingTrends: BorrowingTrendPoint[] = Array.from(
    monthBuckets.entries()
  ).map(([month, counts]) => ({
    month,
    issued: counts.issued,
    returned: counts.returned,
  }));

  // 4. Low-stock books
  const lowStockBooks: LowStockBook[] = bookStats
    .filter((b) => b.availableCopies <= 1)
    .sort(
      (a, b) =>
        a.availableCopies - b.availableCopies ||
        b.pendingReservations - a.pendingReservations
    )
    .slice(0, 10)
    .map((b) => ({
      bookId: b.bookId,
      title: b.title,
      author: b.author,
      availableCopies: b.availableCopies,
      totalCopies: b.totalCopies,
      pendingReservations: b.pendingReservations,
    }));

  // 5. Procurement suggestions
  const reqMap = new Map<
    string,
    { title: string; author: string | null; count: number }
  >();
  for (const r of pendingRequests) {
    const key = r.title.trim().toLowerCase();
    const existing = reqMap.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      reqMap.set(key, { title: r.title, author: r.author, count: 1 });
    }
  }

  const procurementSuggestions = computeProcurementSuggestions(
    bookStats.map((b) => ({
      id: b.bookId,
      title: b.title,
      author: b.author,
      totalCopies: b.totalCopies,
      availableCopies: b.availableCopies,
      pendingReservations: b.pendingReservations,
      recentBorrows: b.borrowCount,
    })),
    Array.from(reqMap.values())
  );

  return {
    kpis: {
      totalBooks: bookAgg._count,
      totalCopies: bookAgg._sum.totalCopies ?? 0,
      totalStudents,
      activeIssues,
      overdueIssues,
      pendingReservations,
      unpaidFines: finesAgg._sum.fineAmount ?? 0,
    },
    mostBorrowedBooks,
    semesterDemand,
    borrowingTrends,
    lowStockBooks,
    procurementSuggestions,
  };
}
