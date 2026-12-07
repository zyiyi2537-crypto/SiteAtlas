import { createRetrievalAdapterFromEnvironment } from "./codeatlas.js";

// Probe for the internal retrieval wiring (Phase 2, R-0): builds the
// adapter exactly as the server does — in-repo retrieval module over its
// stdio tool boundary — and reports the module's index status.
const repositories = (process.env.CODEATLAS_REPOSITORIES || "")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
if (!repositories.length) throw new Error("CODEATLAS_REPOSITORIES must contain at least one approved repository");

const adapter = createRetrievalAdapterFromEnvironment({ repositories });
try {
  const status = await adapter.indexStatus();
  console.log(JSON.stringify({ ok: true, transport: "internal-stdio", repositories, indexStatus: status }, null, 2));
} finally {
  adapter.transport.close();
}
