import { NextResponse } from "next/server";
import { AuthorizationError } from "@/lib/rbac";
import { AppError } from "@/lib/errors";

export function handleApiError(err: unknown) {
  if (err instanceof AuthorizationError || err instanceof AppError) {
    return NextResponse.json(
      { error: err.message },
      { status: err.statusCode }
    );
  }
  console.error("[API Error]", err);
  return NextResponse.json(
    { error: "Internal server error" },
    { status: 500 }
  );
}
