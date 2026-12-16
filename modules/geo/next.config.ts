import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    return [{ source: "/monitor", destination: "/", permanent: false }];
  },
  experimental: {
    agentUpgrade: "security",
    turbopackFileSystemCacheForDev: true,
  },
};

export default nextConfig;
