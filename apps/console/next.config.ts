import type { NextConfig } from "next";
import path from "node:path";
// pnpm workspace root (the apps are built from their own folder). Tells Next where hoisted dependencies live,
// which Vercel builds need; harmless locally.
const workspaceRoot = path.resolve(process.cwd(), "../..");
// Development only: hosts allowed to load /_next/* dev resources. Private LAN ranges and mDNS names are
// matched by pattern so a changed Wi-Fi network or IP needs no restart; public IPs and other DNS names stay blocked.
const lanPatterns = ["*.local", "10.*.*.*", "192.168.*.*", "100.*.*.*", ...Array.from({ length: 16 }, (_, i) => `172.${16 + i}.*.*`)];
const config: NextConfig = {
  transpilePackages: ["@gaming/protocol"],
  turbopack: { root: workspaceRoot },
  outputFileTracingRoot: workspaceRoot,
  allowedDevOrigins: ["localhost", "127.0.0.1", ...lanPatterns, ...(process.env.DEV_HOSTS ?? "").split(",").filter(Boolean)],
};
export default config;
