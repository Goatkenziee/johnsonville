import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Lets several dev servers (parallel agents / CI shards) run side by side.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Native / WASM / long-lived server deps must not be bundled.
  serverExternalPackages: [
    "@electric-sql/pglite",
    "sharp",
    "postgres",
    "@aws-sdk/client-s3",
  ],
  experimental: {
    serverActions: { bodySizeLimit: "50mb" },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
