import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "output/**", // Local test output and browser captures (also ignored by Git).
    "build/**",
    "next-env.d.ts",
    "scripts/*.js",
    "services/geo-monitor/.venv/**",
    "services/geo-monitor/runtime/**",
  ]),
]);

export default eslintConfig;
