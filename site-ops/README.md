# Site operations layer (O-12 / PRD-SITEATLAS §7.4)

The agent operations layer that ships inside every delivered
customer site's own Payload backend — independent of whether the
customer buys managed operations (代运维）.

- `files/src/siteops/**` — the site-side package (Payload plugin,
  collections, global, endpoints, service, model-runtime factory),
  copied into the delivered website tree at `src/siteops/**` by the
  delivery binding (`src/site-ops-binding.js`, driven in CI by
  `ci/site-ops-candidate.mjs`).
- The shared agent engine is NOT duplicated here: the binding copies
  `src/site-ops-policy.js` and `src/site-ops-agent.js` verbatim into
  `src/siteops/engine/*.mjs` (hash-recorded in the binding report),
  so the delivery pipeline and the in-site agent run one engine on
  the same Pi Agent Core runtime.

Discipline (enforced in code, see the plan at
`~/workspace/goals/sitepilot-no-code-platform-development/hidden_files/o12-plan.md`):

- the agent's toolset has no publish operation — drafts only;
  publishing is the site owner's explicit confirmation action;
- every written fact must trace to the task's customer-provided
  material, the operator's instruction, or existing site content;
  missing facts end the task in `needs_material`;
- every action is written to the P-6 audit trail
  (`ops-audit-events`, readable in the backend and via
  `GET /api/ops/audit`).

Model configuration (env only): `SITEOPS_MODEL_BASE_URL`,
`SITEOPS_MODEL`, `SITEOPS_MODEL_API_KEY`. Without them the run
endpoint answers 503 CONFIG_REQUIRED. `SITEOPS_MODEL_MODE=scripted`
with `SITEOPS_SCRIPT_FILE` is a CI-only test seam.
