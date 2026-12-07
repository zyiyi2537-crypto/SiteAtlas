// Site-ops binding driver (PRD-SITEATLAS §7.4 / O-12).
//
// Binds the site operations layer into a sparse-fetched pinned
// Payload website worktree through the delivery core's own binding
// function (src/site-ops-binding.js) and writes the binding report
// (per-file provenance: source path, target path, sha256, plugin
// registration, pinned Pi dependencies). The workflow then installs
// the website workspace and builds the site with the layer inside.
//
// Usage:
//   node ci/site-ops-candidate.mjs --payload-root <dir> --report <file>

import fs from "node:fs";
import path from "node:path";

import { bindSiteOpsLayer, verifySiteOpsBinding } from "../src/site-ops-binding.js";

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const payloadRoot = arg("payload-root");
const reportFile = arg("report");
if (!payloadRoot || !reportFile) {
  console.error("usage: node ci/site-ops-candidate.mjs --payload-root <dir> --report <file>");
  process.exit(2);
}
const websiteRoot = path.join(path.resolve(payloadRoot), "templates", "website");
if (!fs.existsSync(path.join(websiteRoot, "package.json"))) {
  console.error(`Payload website tree not found at ${websiteRoot}`);
  process.exit(2);
}

const report = await bindSiteOpsLayer({ websiteRoot });
await verifySiteOpsBinding({ websiteRoot });

fs.mkdirSync(path.dirname(path.resolve(reportFile)), { recursive: true });
fs.writeFileSync(path.resolve(reportFile), `${JSON.stringify(report, null, 2)}\n`, "utf8");
for (const file of report.files) {
  console.log(`::notice::bound ${file.targetPath} from ${file.sourcePath} sha256=${file.sha256.slice(0, 12)}`);
}
console.log(`::notice::registered ${report.plugin.registration} in ${report.plugin.file}; dependencies ${JSON.stringify(report.dependencies)}`);
console.log(`Bound the site operations layer (${report.files.length} files) into ${websiteRoot}`);
