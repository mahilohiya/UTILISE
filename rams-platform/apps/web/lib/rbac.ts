// Role-Based & Record-Level Access Control engine for RAMS
export type Role = "STUDENT" | "FACULTY" | "LIBRARIAN" | "ADMIN" | "SUPERADMIN";
export type Action = "read" | "create" | "update" | "delete" | "reserve" | "issue";
export type Resource =
  | "Book"
  | "BookCopy"
  | "User"
  | "Reservation"
  | "IssueRecord"
  | "Fine"
  | "AuditLog"
  | "Analytics"
  | "Notification";

export const VALID_ROLES: readonly Role[] = [
  "STUDENT",
  "FACULTY",
  "LIBRARIAN",
  "ADMIN",
  "SUPERADMIN",
];

export interface UserContext {
  id: string;
  role: Role | string;
}

export class AuthorizationError extends Error {
  readonly statusCode: number;

  constructor(message = "Forbidden", statusCode = 403) {
    super(message);
    this.name = "AuthorizationError";
    this.statusCode = statusCode;
  }
}

export function isStaffRole(role: string | undefined | null): boolean {
  return role === "LIBRARIAN" || role === "ADMIN" || role === "SUPERADMIN";
}

export function isAdminRole(role: string | undefined | null): boolean {
  return role === "ADMIN" || role === "SUPERADMIN";
}

export function can(
  user: UserContext | null | undefined,
  action: Action,
  resource: Resource
): boolean {
  if (!user || !VALID_ROLES.includes(user.role as Role)) return false;
  if (user.role === "SUPERADMIN") return true;

  switch (resource) {
    case "Book":
    case "BookCopy":
      if (action === "read") return true;
      if (action === "reserve") return ["STUDENT", "FACULTY"].includes(user.role);
      if (["create", "update", "delete", "issue"].includes(action)) {
        return ["LIBRARIAN", "ADMIN"].includes(user.role);
      }
      break;
    case "Reservation":
      if (action === "read" || action === "create") return true;
      if (action === "update" || action === "delete") {
        // Students/Faculty can cancel their own reservations (enforced via canAccessRecord)
        // Librarians/Admins can update/cancel any reservation
        return ["STUDENT", "FACULTY", "LIBRARIAN", "ADMIN"].includes(user.role);
      }
      break;
    case "IssueRecord":
      if (action === "read") return true; // Record-level check restricts students to their own
      if (["create", "update", "delete", "issue"].includes(action)) {
        return ["LIBRARIAN", "ADMIN"].includes(user.role);
      }
      break;
    case "Notification":
      return ["read", "update"].includes(action);
    case "Fine":
      if (action === "read") return true;
      if (["create", "update"].includes(action)) {
        return ["LIBRARIAN", "ADMIN"].includes(user.role);
      }
      break;
    case "Analytics":
      if (action === "read") return ["LIBRARIAN", "ADMIN"].includes(user.role);
      break;
    case "User":
      if (action === "read") return ["LIBRARIAN", "ADMIN"].includes(user.role);
      if (["create", "update", "delete"].includes(action)) return user.role === "ADMIN";
      break;
    case "AuditLog":
      return user.role === "ADMIN" && action === "read";
  }
  return false;
}

/**
 * Record-level access control:
 * - Staff (LIBRARIAN, ADMIN, SUPERADMIN) can access all library records.
 * - Students and Faculty can only access records they own (recordOwnerId === user.id).
 */
export function canAccessRecord(
  user: UserContext | null | undefined,
  resource: Resource,
  recordOwnerId: string
): boolean {
  if (!user || !VALID_ROLES.includes(user.role as Role)) return false;
  if (user.role === "SUPERADMIN") return true;

  if (resource === "AuditLog") {
    return user.role === "ADMIN";
  }

  if (isStaffRole(user.role)) {
    return true;
  }

  // Students & Faculty can only access their own records
  return user.id === recordOwnerId;
}

export function assertPermission(
  user: UserContext | null | undefined,
  action: Action,
  resource: Resource
): asserts user is UserContext {
  if (!user) {
    throw new AuthorizationError("Authentication required.", 401);
  }
  if (!can(user, action, resource)) {
    throw new AuthorizationError(
      `Forbidden: role ${user.role} cannot ${action} ${resource}.`,
      403
    );
  }
}

export function assertRecordAccess(
  user: UserContext | null | undefined,
  resource: Resource,
  recordOwnerId: string
): asserts user is UserContext {
  if (!user) {
    throw new AuthorizationError("Authentication required.", 401);
  }
  if (!canAccessRecord(user, resource, recordOwnerId)) {
    throw new AuthorizationError(
      `Forbidden: you do not have access to this ${resource} record.`,
      403
    );
  }
}

/**
 * Builds a Prisma `where` scope filter so non-staff users only query their own rows.
 */
export function scopeByUser(
  user: UserContext | null | undefined
): { userId?: string } {
  if (!user) {
    throw new AuthorizationError("Authentication required.", 401);
  }
  if (isStaffRole(user.role)) {
    return {};
  }
  return { userId: user.id };
}
