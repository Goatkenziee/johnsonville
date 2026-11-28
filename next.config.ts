import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server bundle for Docker / VPS deploys (the worker runs beside it).
  output: "standalone",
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
