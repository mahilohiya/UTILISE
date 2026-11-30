import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api-error";
import {
  listReservationsForUser,
  reserveBookForUser,
} from "@/lib/services/library";

const createReservationSchema = z.object({
  bookId: z.string().min(1),
  allowWaitlist: z.boolean().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    const userId = req.nextUrl.searchParams.get("userId") ?? undefined;
    const reservations = await listReservationsForUser(
      prisma,
      session?.user,
      userId
    );
    return NextResponse.json({ reservations });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    const body = await req.json();
    const parsed = createReservationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const result = await reserveBookForUser(
      prisma,
      session?.user,
      parsed.data.bookId,
      { allowWaitlist: parsed.data.allowWaitlist }
    );
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
