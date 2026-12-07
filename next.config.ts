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
  async headers() {
    const common = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
    ];
    return [
      // Every page except the chromeless player refuses to be framed by other sites (clickjacking).
      // Next's own /_next/ routes (assets, dev hot reload) are left alone.
      {
        source: "/((?!embed/|_next/).*)",
        headers: [...common, { key: "X-Frame-Options", value: "SAMEORIGIN" }, { key: "Content-Security-Policy", value: "frame-ancestors 'self'" }],
      },
      // The channel player (/embed/:id) is meant to be placed on any site.
      { source: "/embed/:path*", headers: [...common, { key: "Content-Security-Policy", value: "frame-ancestors *" }] },
    ];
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
