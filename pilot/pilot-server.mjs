// Pilot server: mirrors the standalone main wiring in src/server.js, with
// two pilot-specific differences:
//   1. The retrieval adapter is constructed with an explicit licenseReferences
//      map (deployment configuration). The standalone main passes none, and
//      the retrieval backend's search results carry no license_reference, so
//      through `node src/server.js` every component-plan entry degrades to
//      "license_missing". The references declared here are for pinned,
//      license-verified sources only (Payload website template: MIT, verified
//      in sources/payload-website.lock.json and the component-library review).
//   2. Everything else (stores, tokens, model, payload build, QA) is driven
//      by the same environment variables as the standalone main, so the same
//      script runs the local front half, the Actions build half and the
//      local back half against one transferred SQLite run DB.
import { SitePilotStore } from "../src/core.js";
import { JsonSitePilotStore, SqliteSitePilotStore } from "../src/persistence.js";
import { EvidenceStore, JsonEvidenceStore, SqliteEvidenceStore } from "../src/evidence.js";
import { BlockRegistry, JsonBlockRegistry, SqliteBlockRegistry } from "../src/registry.js";
import { GrantStore, SqliteGrantStore } from "../src/grants.js";
import { createRetrievalAdapterFromEnvironment } from "../src/codeatlas.js";
import { PayloadHttpSandboxBackend, PayloadSandboxAdapter } from "../src/payload-adapter.js";
import { QualityAdapter } from "../src/quality-adapter.js";
import { PlaywrightPreviewAdapter } from "../src/playwright-preview.js";
import { PayloadBuildPipeline } from "../src/payload-build.js";
import { createOpenAICompatibleIntakeAdapter } from "../src/intake.js";
import { createPiModelRuntime } from "../src/agent-runtime.js";
import { JsonToolJournal, resolveToolJournalPath } from "../src/tool-runtime.js";
import { createServer } from "../src/server.js";

const port = Number(process.env.PORT || 3100);
const databaseFile = process.env.SITEPILOT_DB_FILE;
if (databaseFile && [process.env.SITEPILOT_STATE_FILE, process.env.SITEPILOT_EVIDENCE_FILE, process.env.SITEPILOT_REGISTRY_FILE, process.env.SITEPILOT_GRANTS_DB].some(Boolean)) throw new Error("Configure either SITEPILOT_DB_FILE or legacy state files, not both");
const store = databaseFile ? new SqliteSitePilotStore(databaseFile) : process.env.SITEPILOT_STATE_FILE ? new JsonSitePilotStore(process.env.SITEPILOT_STATE_FILE) : new SitePilotStore();
const configuredJournalPath = resolveToolJournalPath({
  explicitPath: process.env.SITEPILOT_TOOL_JOURNAL_PATH,
  databaseFile,
  stateFile: process.env.SITEPILOT_STATE_FILE,
});
const agentToolJournal = configuredJournalPath ? new JsonToolJournal(configuredJournalPath) : null;
const evidence = databaseFile ? new SqliteEvidenceStore(databaseFile) : process.env.SITEPILOT_EVIDENCE_FILE ? new JsonEvidenceStore(process.env.SITEPILOT_EVIDENCE_FILE) : new EvidenceStore();
const registry = databaseFile ? new SqliteBlockRegistry(databaseFile) : process.env.SITEPILOT_REGISTRY_FILE ? new JsonBlockRegistry(process.env.SITEPILOT_REGISTRY_FILE) : new BlockRegistry();
const codeAtlasSettings = [process.env.CODEATLAS_MCP_TOKEN, process.env.CODEATLAS_REPOSITORIES];
if (codeAtlasSettings.some(Boolean) && codeAtlasSettings.some((value) => !value)) throw new Error("Configure CODEATLAS_MCP_TOKEN and CODEATLAS_REPOSITORIES together");
const licenseReferences = process.env.SITEATLAS_LICENSE_REFERENCES
  ? JSON.parse(process.env.SITEATLAS_LICENSE_REFERENCES)
  : { "payloadcms-payload": "MIT", "siteatlas-component-library-01": "MIT" };
const codeAtlas = codeAtlasSettings.every(Boolean) ? createRetrievalAdapterFromEnvironment({ licenseReferences }) : null;
const payloadSettings = [process.env.PAYLOAD_SANDBOX_URL, process.env.PAYLOAD_SANDBOX_TOKEN];
if (payloadSettings.some(Boolean) && payloadSettings.some((value) => !value)) throw new Error("Configure PAYLOAD_SANDBOX_URL and PAYLOAD_SANDBOX_TOKEN together");
const payload = payloadSettings.every(Boolean) ? new PayloadSandboxAdapter({ backend: new PayloadHttpSandboxBackend({ baseUrl: process.env.PAYLOAD_SANDBOX_URL, token: process.env.PAYLOAD_SANDBOX_TOKEN }) }) : null;
const host = process.env.SITEPILOT_HOST || "127.0.0.1";
if (host !== "127.0.0.1" && host !== "0.0.0.0") throw new Error("SITEPILOT_HOST must be 127.0.0.1 or 0.0.0.0");
const grants = databaseFile ? new SqliteGrantStore(databaseFile) : process.env.SITEPILOT_GRANTS_DB ? new SqliteGrantStore(process.env.SITEPILOT_GRANTS_DB) : new GrantStore();
const quality = process.env.SITEPILOT_QA_PREVIEWS && process.env.SITEPILOT_QA_ARTIFACT_ROOT ? new QualityAdapter({ preview: new PlaywrightPreviewAdapter({ previews: JSON.parse(process.env.SITEPILOT_QA_PREVIEWS), artifactRoot: process.env.SITEPILOT_QA_ARTIFACT_ROOT, ...(process.env.PILOT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PILOT_CHROMIUM_EXECUTABLE } : {}) }) }) : null;
const payloadBuildSettings = [process.env.SITEPILOT_PAYLOAD_SOURCE_ROOT, process.env.SITEPILOT_WORKTREE_ROOT, process.env.SITEPILOT_SANDBOX_IMAGE, process.env.SITEPILOT_PNPM_STORE_ROOT];
const payloadBuild = payloadBuildSettings.every(Boolean) ? new PayloadBuildPipeline({ sourceRoot: process.env.SITEPILOT_PAYLOAD_SOURCE_ROOT, worktreeRoot: process.env.SITEPILOT_WORKTREE_ROOT, image: process.env.SITEPILOT_SANDBOX_IMAGE, pnpmStoreRoot: process.env.SITEPILOT_PNPM_STORE_ROOT, previewNetwork: process.env.SITEPILOT_PAYLOAD_PREVIEW_NETWORK }) : null;
const server = createServer(store, {}, evidence, registry, codeAtlas, payload, quality, { worktreeRoot: process.env.SITEPILOT_WORKTREE_ROOT }, grants, payloadBuild, null, createOpenAICompatibleIntakeAdapter, createPiModelRuntime, agentToolJournal);
// Pilot deployment tweak: Node's default requestTimeout (300s) kills
// synchronous agent-supervisor sessions whose model calls run longer
// (observed with MiMo's current latency: the creation supervisor died at
// exactly ~300s with no persisted state). The stock standalone main does
// not lift it — recorded as a pilot finding. Lift it here only.
server.requestTimeout = 0;
server.headersTimeout = 0;
server.listen(port, host, () => console.log(`Pilot API listening on http://${host}:${port}`));
