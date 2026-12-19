import type { NextConfig } from "next";

// Static export: CI builds, nginx serves files, the 1.8GiB server never
// compiles and runs no extra Node runtime. Console frontend talks to the
// existing console API (/api/**) unchanged.
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
};

export default nextConfig;
