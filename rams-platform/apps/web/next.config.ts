import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@rams/database"],
  serverExternalPackages: ["argon2", "bullmq", "ioredis"],
  experimental: {
    serverActions: {
      bodySizeLimit: "2mb",
    },
  },
};

export default nextConfig;
