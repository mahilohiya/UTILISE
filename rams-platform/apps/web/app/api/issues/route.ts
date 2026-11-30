import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api-error";
import {
  issueBookByBarcodeForUser,
  listIssuesForUser,
  returnBookByBarcodeForUser,
} from "@/lib/services/library";

const issueActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("issue"),
    barcode: z.string().min(1),
    userIdentifier: z.string().min(1),
  }),
  z.object({
    action: z.literal("return"),
    barcode: z.string().min(1),
  }),
]);

export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    const userId = req.nextUrl.searchParams.get("userId") ?? undefined;
    const issues = await listIssuesForUser(prisma, session?.user, userId);
    return NextResponse.json({ issues });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    const body = await req.json();
    const parsed = issueActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    if (parsed.data.action === "issue") {
      const res = await issueBookByBarcodeForUser(
        prisma,
        session?.user,
        parsed.data.barcode,
        parsed.data.userIdentifier
      );
      return NextResponse.json(res, { status: 201 });
    }

    const res = await returnBookByBarcodeForUser(
      prisma,
      session?.user,
      parsed.data.barcode
    );
    return NextResponse.json(res);
  } catch (err) {
    return handleApiError(err);
  }
}
