import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api-error";
import {
  cancelReservationForUser,
  getReservationForUser,
} from "@/lib/services/library";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    const { id } = await context.params;
    const reservation = await getReservationForUser(prisma, session?.user, id);
    return NextResponse.json({ reservation });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    const { id } = await context.params;
    const result = await cancelReservationForUser(prisma, session?.user, id);
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}
