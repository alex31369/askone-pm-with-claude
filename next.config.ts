import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    ] },
    { source: "/((?!embed(?:/|$)).*)", headers: [{ key: "X-Frame-Options", value: "DENY" }] },
    { source: "/embed/:path*", headers: [
      { key: "X-Robots-Tag", value: "noindex, nofollow" },
      { key: "Strict-Transport-Security", value: "max-age=31536000" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
      { key: "X-XSS-Protection", value: "0" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    ] },
    { source: "/r/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }];
  },
  // The documentation lives at `/docs`, beside `/docs/zoom` and `/docs/chatgpt`,
  // which listings already point at; `/documentation` is the address people are
  // given. Permanent (308), so search engines index `/docs`, and a guide's path
  // carries over. Next applies redirects before the proxy and the filesystem.
  async redirects() {
    return [
      { source: "/documentation", destination: "/docs", permanent: true },
      { source: "/documentation/:path*", destination: "/docs/:path*", permanent: true },
    ];
  },
  // No Next.js badge over the room. The overlay still reports real errors.
  devIndicators: false,
  // `next dev` otherwise appends its own block to AGENTS.md on every run.
  // That file is the agent's to manage — the one thing
  // worth keeping from the block is a line in AGENTS.md's Stack section instead.
  agentRules: false,
  // The e2e suite builds and serves from its own directory, so it never fights
  // a `next dev` you have open (Next refuses a second dev server in one repo).
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
};

export default nextConfig;
