import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingIncludes: {
    "/app/diagrams/[id]": ["./modules/diagram/assets/shape-packs/**/*"],
  },
  devIndicators: false,
  // MCP links use the loopback IP (see modules/mcp/auth.ts); allow it to load dev assets.
  allowedDevOrigins: ["127.0.0.1"],
  redirects() {
    return [{ source: "/", destination: "/app", permanent: false }];
  },
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "globals.css": {
        loaders: ["@tailwindcss/turbopack"],
      },
    },
  },
};

export default nextConfig;
