import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getRedisConnection } from "@/lib/queue/connection";

export async function GET() {
  let database: "up" | "down" = "down";
  let redis: "up" | "down" | "unconfigured" = process.env.REDIS_URL
    ? "down"
    : "unconfigured";

  try {
    await prisma.$queryRaw`SELECT 1`;
    database = "up";
  } catch {
    database = "down";
  }

  if (process.env.REDIS_URL) {
    try {
      const client = getRedisConnection();
      const pong = await client.ping();
      redis = pong === "PONG" ? "up" : "down";
    } catch {
      redis = "down";
    }
  }

  const healthy = database === "up";
  return NextResponse.json(
    {
      status: healthy ? "healthy" : "degraded",
      timestamp: new Date().toISOString(),
      services: { database, redis },
    },
    { status: healthy ? 200 : 503 }
  );
}
