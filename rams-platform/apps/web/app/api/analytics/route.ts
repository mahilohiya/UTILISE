import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/api-error";
import { getLibraryAnalytics } from "@/lib/services/analytics";

export async function GET() {
  try {
    const session = await auth();
    const analytics = await getLibraryAnalytics(prisma, session?.user);
    return NextResponse.json(analytics);
  } catch (err) {
    return handleApiError(err);
  }
}
