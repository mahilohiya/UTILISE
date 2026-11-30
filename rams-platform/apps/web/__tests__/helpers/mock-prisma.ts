import type { PrismaClient } from "@rams/database";

export interface MockBook {
  id: string;
  title: string;
  author: string;
  totalCopies: number;
  availableCopies: number;
  departmentId: string | null;
  semesterId: string | null;
}

export interface MockBookCopy {
  id: string;
  bookId: string;
  barcode: string;
  status: "AVAILABLE" | "ISSUED" | "LOST" | "DAMAGED" | "RESERVED";
}

export interface MockUser {
  id: string;
  name: string;
  email: string;
  usn: string | null;
  role: "STUDENT" | "FACULTY" | "LIBRARIAN" | "ADMIN" | "SUPERADMIN";
}

export interface MockIssueRecord {
  id: string;
  bookCopyId: string;
  userId: string;
  issueDate: Date;
  dueDate: Date;
  returnDate: Date | null;
  fineAmount: number;
  fineStatus: string | null;
  renewedCount: number;
  status: "ACTIVE" | "RETURNED" | "OVERDUE";
}

export interface MockReservation {
  id: string;
  bookId: string;
  bookCopyId: string | null;
  userId: string;
  requestedAt: Date;
  status: "PENDING" | "FULFILLED" | "CANCELLED" | "EXPIRED";
  notifiedAt: Date | null;
  holdUntil: Date | null;
}

export interface MockNotification {
  id: string;
  userId: string;
  type: string;
  message: string;
  read: boolean;
  createdAt: Date;
}

export interface MockAuditLog {
  id: string;
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  metadata?: unknown;
  timestamp: Date;
}

export interface MockFineRule {
  id: string;
  perDayAmount: number;
  gracePeriodDays: number;
  maxFineCap: number;
}

export interface MockBookRequest {
  id: string;
  userId: string;
  title: string;
  author: string | null;
  status: "PENDING" | "APPROVED" | "ORDERED" | "FULFILLED" | "REJECTED";
}

export function createMockPrisma() {
  let seq = 1;
  const nextId = (prefix: string) => `${prefix}-${seq++}`;

  const state = {
    books: new Map<string, MockBook>(),
    bookCopies: new Map<string, MockBookCopy>(),
    users: new Map<string, MockUser>(),
    issueRecords: new Map<string, MockIssueRecord>(),
    reservations: new Map<string, MockReservation>(),
    notifications: new Map<string, MockNotification>(),
    auditLogs: new Map<string, MockAuditLog>(),
    fineRules: new Map<string, MockFineRule>(),
    bookRequests: new Map<string, MockBookRequest>(),
    semesters: new Map<string, { id: string; number: number }>(),
    departments: new Map<string, { id: string; code: string }>(),
  };

  // Serialize $transaction calls like PostgreSQL Serializable isolation
  let txChain = Promise.resolve();

  function matchesWhere(item: Record<string, any>, where: Record<string, any> = {}): boolean {
    for (const [key, val] of Object.entries(where)) {
      if (val === undefined) continue;
      if (key === "OR" && Array.isArray(val)) {
        if (!val.some((sub) => matchesWhere(item, sub))) return false;
        continue;
      }
      if (key === "bookCopy" && val && typeof val === "object") {
        const copy = state.bookCopies.get(item.bookCopyId);
        if (!copy || !matchesWhere(copy, val)) return false;
        continue;
      }
      if (val !== null && typeof val === "object" && !(val instanceof Date)) {
        const field = item[key];
        if ("in" in val && Array.isArray(val.in)) {
          if (!val.in.includes(field)) return false;
        }
        if ("not" in val) {
          if (val.not === null && field === null) return false;
          if (val.not !== null && field === val.not) return false;
        }
        if ("gt" in val && !(field > val.gt)) return false;
        if ("gte" in val && !(field >= val.gte)) return false;
        if ("lt" in val && !(field < val.lt)) return false;
        if ("lte" in val && !(field <= val.lte)) return false;
      } else {
        if (item[key] !== val) return false;
      }
    }
    return true;
  }

  function applyUpdate(item: Record<string, any>, data: Record<string, any>) {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === "object" && !(v instanceof Date)) {
        if ("increment" in v) {
          item[k] = (item[k] ?? 0) + v.increment;
          continue;
        }
        if ("decrement" in v) {
          item[k] = (item[k] ?? 0) - v.decrement;
          continue;
        }
      }
      item[k] = v;
    }
  }

  function hydrateIssue(issue: MockIssueRecord, include?: any) {
    const res: any = { ...issue };
    if (include?.bookCopy) {
      const copy = state.bookCopies.get(issue.bookCopyId)!;
      res.bookCopy = { ...copy };
      if (include.bookCopy.include?.book) {
        res.bookCopy.book = state.books.get(copy.bookId) ?? null;
      }
    }
    if (include?.user) {
      res.user = state.users.get(issue.userId) ?? null;
    }
    return res;
  }

  function hydrateReservation(r: MockReservation, include?: any) {
    const res: any = { ...r };
    if (include?.book) {
      const book = state.books.get(r.bookId)!;
      res.book = {
        ...book,
        semester: book.semesterId ? state.semesters.get(book.semesterId) ?? null : null,
      };
    }
    if (include?.bookCopy) {
      res.bookCopy = r.bookCopyId ? state.bookCopies.get(r.bookCopyId) ?? null : null;
    }
    return res;
  }

  const client: any = {
    state,
    book: {
      findUnique: async ({ where }: any) => state.books.get(where.id) ?? null,
      aggregate: async () => {
        let totalCopies = 0;
        for (const b of state.books.values()) totalCopies += b.totalCopies;
        return { _sum: { totalCopies }, _count: state.books.size };
      },
      findMany: async () => {
        const copiesByBook = new Map<string, MockBookCopy[]>();
        for (const c of state.bookCopies.values()) {
          const arr = copiesByBook.get(c.bookId) ?? [];
          arr.push(c);
          copiesByBook.set(c.bookId, arr);
        }
        const issueCountByCopy = new Map<string, number>();
        for (const i of state.issueRecords.values()) {
          issueCountByCopy.set(i.bookCopyId, (issueCountByCopy.get(i.bookCopyId) ?? 0) + 1);
        }
        const pendingResByBook = new Map<string, number>();
        for (const r of state.reservations.values()) {
          if (r.status === "PENDING") {
            pendingResByBook.set(r.bookId, (pendingResByBook.get(r.bookId) ?? 0) + 1);
          }
        }
        return Array.from(state.books.values()).map((b) => ({
          ...b,
          department: b.departmentId ? state.departments.get(b.departmentId) ?? null : null,
          semester: b.semesterId ? state.semesters.get(b.semesterId) ?? null : null,
          copies: (copiesByBook.get(b.id) ?? []).map((c) => ({
            id: c.id,
            _count: { issueRecords: issueCountByCopy.get(c.id) ?? 0 },
          })),
          _count: { reservations: pendingResByBook.get(b.id) ?? 0 },
        }));
      },
      update: async ({ where, data }: any) => {
        const book = state.books.get(where.id);
        if (!book) throw new Error("Book not found");
        applyUpdate(book, data);
        return book;
      },
    },
    bookCopy: {
      findUnique: async ({ where, include }: any) => {
        const copy = Array.from(state.bookCopies.values()).find((c) =>
          where.id ? c.id === where.id : c.barcode === where.barcode
        );
        if (!copy) return null;
        const res: any = { ...copy };
        if (include?.book) res.book = state.books.get(copy.bookId);
        if (include?.issueRecords) {
          res.issueRecords = Array.from(state.issueRecords.values()).filter(
            (i) => i.bookCopyId === copy.id && matchesWhere(i, include.issueRecords.where)
          );
        }
        return res;
      },
      findFirst: async ({ where }: any) => {
        return (
          Array.from(state.bookCopies.values()).find((c) =>
            matchesWhere(c, where)
          ) ?? null
        );
      },
      update: async ({ where, data }: any) => {
        const copy = state.bookCopies.get(where.id);
        if (!copy) throw new Error("Copy not found");
        applyUpdate(copy, data);
        return copy;
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const c of state.bookCopies.values()) {
          if (matchesWhere(c, where)) {
            applyUpdate(c, data);
            count++;
          }
        }
        return { count };
      },
    },
    user: {
      findFirst: async ({ where }: any) =>
        Array.from(state.users.values()).find((u) => matchesWhere(u, where)) ?? null,
      count: async ({ where }: any) =>
        Array.from(state.users.values()).filter((u) => matchesWhere(u, where)).length,
    },
    issueRecord: {
      findFirst: async ({ where }: any) =>
        Array.from(state.issueRecords.values()).find((i) =>
          matchesWhere(i, where)
        ) ?? null,
      findMany: async ({ where, include, select }: any = {}) =>
        Array.from(state.issueRecords.values())
          .filter((i) => matchesWhere(i, where))
          .map((i) => {
            const copySelector = include?.bookCopy ?? select?.bookCopy;
            if (!include && !copySelector) return { ...i };
            const res = hydrateIssue(i, include);
            if (copySelector?.select?.book && !res.bookCopy) {
              const copy = state.bookCopies.get(i.bookCopyId)!;
              const book = state.books.get(copy.bookId)!;
              res.bookCopy = {
                book: {
                  id: book.id,
                  semester: book.semesterId
                    ? state.semesters.get(book.semesterId) ?? null
                    : null,
                },
              };
            }
            return res;
          }),
      count: async ({ where }: any = {}) =>
        Array.from(state.issueRecords.values()).filter((i) =>
          matchesWhere(i, where)
        ).length,
      aggregate: async ({ where }: any = {}) => {
        let fineAmount = 0;
        for (const i of state.issueRecords.values()) {
          if (matchesWhere(i, where)) fineAmount += i.fineAmount;
        }
        return { _sum: { fineAmount } };
      },
      create: async ({ data }: any) => {
        const record: MockIssueRecord = {
          id: nextId("issue"),
          bookCopyId: data.bookCopyId,
          userId: data.userId,
          issueDate: data.issueDate ?? new Date(),
          dueDate: data.dueDate,
          returnDate: null,
          fineAmount: 0,
          fineStatus: null,
          renewedCount: 0,
          status: data.status ?? "ACTIVE",
        };
        state.issueRecords.set(record.id, record);
        return record;
      },
      update: async ({ where, data }: any) => {
        const record = state.issueRecords.get(where.id);
        if (!record) throw new Error("Issue not found");
        applyUpdate(record, data);
        return record;
      },
    },
    reservation: {
      findUnique: async ({ where, include }: any) => {
        const r = state.reservations.get(where.id);
        return r ? hydrateReservation(r, include) : null;
      },
      findFirst: async ({ where, orderBy }: any) => {
        const list = Array.from(state.reservations.values()).filter((r) =>
          matchesWhere(r, where)
        );
        if (orderBy?.requestedAt === "asc") {
          list.sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime());
        }
        return list[0] ?? null;
      },
      findMany: async ({ where, include }: any = {}) =>
        Array.from(state.reservations.values())
          .filter((r) => matchesWhere(r, where))
          .map((r) => hydrateReservation(r, include)),
      count: async ({ where }: any = {}) =>
        Array.from(state.reservations.values()).filter((r) =>
          matchesWhere(r, where)
        ).length,
      create: async ({ data }: any) => {
        const r: MockReservation = {
          id: nextId("res"),
          bookId: data.bookId,
          bookCopyId: data.bookCopyId ?? null,
          userId: data.userId,
          requestedAt: data.requestedAt ?? new Date(),
          status: data.status ?? "PENDING",
          notifiedAt: data.notifiedAt ?? null,
          holdUntil: data.holdUntil ?? null,
        };
        state.reservations.set(r.id, r);
        return r;
      },
      update: async ({ where, data }: any) => {
        const r = state.reservations.get(where.id);
        if (!r) throw new Error("Reservation not found");
        applyUpdate(r, data);
        return r;
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const r of state.reservations.values()) {
          if (matchesWhere(r, where)) {
            applyUpdate(r, data);
            count++;
          }
        }
        return { count };
      },
    },
    notification: {
      findFirst: async ({ where }: any) =>
        Array.from(state.notifications.values()).find((n) =>
          matchesWhere(n, where)
        ) ?? null,
      create: async ({ data }: any) => {
        const n: MockNotification = {
          id: nextId("notif"),
          userId: data.userId,
          type: data.type,
          message: data.message,
          read: false,
          createdAt: new Date(),
        };
        state.notifications.set(n.id, n);
        return n;
      },
    },
    auditLog: {
      create: async ({ data }: any) => {
        const a: MockAuditLog = {
          id: nextId("audit"),
          actorId: data.actorId,
          action: data.action,
          entityType: data.entityType,
          entityId: data.entityId,
          metadata: data.metadata,
          timestamp: new Date(),
        };
        state.auditLogs.set(a.id, a);
        return a;
      },
    },
    fineRule: {
      findFirst: async () =>
        Array.from(state.fineRules.values())[0] ?? null,
    },
    bookRequest: {
      findMany: async ({ where }: any = {}) =>
        Array.from(state.bookRequests.values()).filter((r) =>
          matchesWhere(r, where)
        ),
    },
    $transaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      const run = txChain.then(() => fn(client));
      txChain = run.then(
        () => undefined,
        () => undefined
      );
      return run;
    },
  };

  return client as PrismaClient & { state: typeof state };
}
