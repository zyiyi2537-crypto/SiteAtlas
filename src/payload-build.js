import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import net from "node:net";
import { execFile as nodeExecFile } from "node:child_process";
import { promisify } from "node:util";

import lock from "../sources/payload-website.lock.json" with { type: "json" };
import { PolicyError } from "./core.js";
import { TemplateSnapshotVerifier } from "./template-verifier.js";
import { ProjectWorktreeManager } from "./worktree.js";
import { BuildExecutor, DockerSandboxRunner, LockedDependencyInstaller } from "./build-executor.js";
import { verifyPayloadCandidateBinding } from "./payload-binding.js";

const execFile = promisify(nodeExecFile);

// Build-recipe adjustments the pinned website template needs inside the
// candidate worktree, adopted from the template's own CI workflow
// (.github/workflows/payload-website-build.yml in the pinned source),
// which applies exactly these edits to the same pinned commit:
//  - tsconfig baseUrl "." so the template's "@/*" path alias resolves
//    under the filtered workspace install;
//  - a webpack resolve.alias for "@" and "@payload-config" injected into
//    next.config.ts ahead of its extensionAlias block (the pinned
//    template ships neither the alias nor the baseUrl — without the
//    alias, webpack compile fails with "Can't resolve '@/...'", CI run
//    #13; a local experiment tree that already carried the alias masked
//    this until the run);
//  - a templates/website/node_modules/typescript link to the workspace
//    root's typescript when the filtered install did not create one
//    (Next's necessary-dependencies probe looks there; the workspace
//    catalog installs @typescript/typescript6 at the root only).
// The worktree is disposable and candidate-bound, so these edits never
// touch the pinned source. Missing files (a non-template worktree) are
// reported in the outcome instead of throwing, so unit-level pipelines
// with fixture worktrees keep their existing behavior.
export async function applyWebsiteBuildRecipe(actualProject) {
  const outcome = { tsconfigBaseUrl: "absent", nextConfigAlias: "absent", typescriptLink: "absent" };
  const websiteRoot = path.join(actualProject, "templates", "website");
  const tsconfigPath = path.join(websiteRoot, "tsconfig.json");
  try {
    const tsconfig = JSON.parse(await fs.readFile(tsconfigPath, "utf8"));
    if (tsconfig.compilerOptions?.baseUrl) {
      outcome.tsconfigBaseUrl = "present";
    } else {
      tsconfig.compilerOptions = { ...(tsconfig.compilerOptions || {}), baseUrl: "." };
      await fs.writeFile(tsconfigPath, `${JSON.stringify(tsconfig, null, 2)}\n`);
      outcome.tsconfigBaseUrl = "set";
    }
  } catch { /* no template tsconfig in this worktree */ }
  const nextConfigPath = path.join(websiteRoot, "next.config.ts");
  try {
    const source = await fs.readFile(nextConfigPath, "utf8");
    if (source.includes('"@": path.resolve(dirname, "src")')) {
      outcome.nextConfigAlias = "present";
    } else {
      const marker = "webpackConfig.resolve.extensionAlias = {";
      if (source.includes(marker)) {
        const aliasLine = 'webpackConfig.resolve.alias = { ...(webpackConfig.resolve.alias || {}), "@": path.resolve(dirname, "src"), "@payload-config": path.resolve(dirname, "src/payload.config.ts") };';
        await fs.writeFile(nextConfigPath, source.replace(marker, `${aliasLine}\n    ${marker}`));
        outcome.nextConfigAlias = "set";
      }
    }
  } catch { /* no template next.config.ts in this worktree */ }
  const linkPath = path.join(websiteRoot, "node_modules", "typescript");
  const rootTypescript = path.join(actualProject, "node_modules", "typescript");
  try {
    await fs.lstat(linkPath);
    outcome.typescriptLink = "present";
  } catch {
    try {
      await fs.lstat(rootTypescript);
      await fs.symlink(path.join("..", "..", "..", "node_modules", "typescript"), linkPath, "dir");
      outcome.typescriptLink = "created";
    } catch { /* root typescript not installed in this worktree */ }
  }
  return Object.freeze(outcome);
}

export class PayloadBuildPipeline {
  constructor({ sourceRoot, worktreeRoot, image, pnpmStoreRoot = null, runner = execFile, previewNetwork = null, previewFetch = globalThis.fetch } = {}) {
    if (![sourceRoot, worktreeRoot].every((value) => typeof value === "string" && path.isAbsolute(value))) throw new PolicyError("Payload source and worktree roots must be absolute", "CONFIG_REQUIRED");
    this.sourceRoot = path.resolve(sourceRoot);
    this.worktreeRoot = path.resolve(worktreeRoot);
    if (pnpmStoreRoot !== null && (typeof pnpmStoreRoot !== "string" || !path.isAbsolute(pnpmStoreRoot))) throw new PolicyError("Payload pnpm store root must be absolute", "CONFIG_REQUIRED");
    this.pnpmStoreRoot = pnpmStoreRoot ? path.resolve(pnpmStoreRoot) : null;
    this.runner = runner;
    this.image = image;
    this.previewNetwork = previewNetwork;
    this.previewFetch = previewFetch;
  }

  async prepare({ projectId, runId, grant } = {}) {
    if (grant?.level !== "L2") throw new PolicyError("Payload worktree preparation requires L2", "POLICY_DENIED");
    const verified = await new TemplateSnapshotVerifier({ lock, root: this.sourceRoot }).verify();
    const head = (await this.git(["-C", this.sourceRoot, "rev-parse", "HEAD"])).trim().toLowerCase();
    if (head !== lock.commit) throw new PolicyError("Payload source HEAD differs from lock", "STALE_REVISION");
    const dirty = (await this.git(["-C", this.sourceRoot, "status", "--porcelain", "--untracked-files=all"])).trim();
    if (dirty) throw new PolicyError("Pinned Payload source has local changes", "STALE_REVISION");
    const manager = new ProjectWorktreeManager({ root: this.worktreeRoot, snapshots: { [lock.commit]: { path: this.sourceRoot, includePaths: lock.includePaths, projectPath: lock.path } }, runner: this.runner });
    const worktree = await manager.create({ projectId, runId, templateCommit: lock.commit, grant });
    return Object.freeze({ ...worktree, sourceId: lock.sourceId, templateManifestHash: verified.manifestHash, buildState: "prepared_not_built" });
  }

  async build({ candidateId, candidateHash, worktree, grant } = {}) {
    if (grant?.level !== "L2") throw new PolicyError("Payload build requires L2", "POLICY_DENIED");
    if (!worktree || worktree.baseCommit !== lock.commit || typeof worktree.repositoryPathRef !== "string") throw new PolicyError("Build requires a pinned Payload worktree", "STALE_REVISION");
    const runtimeSandbox = new DockerSandboxRunner({ image: this.image, runner: this.runner });
    const root = path.resolve(this.worktreeRoot);
    const projectRoot = path.resolve(root, worktree.repositoryPathRef);
    const [actualRoot, actualProject] = await Promise.all([fs.realpath(root), fs.realpath(projectRoot)]);
    if (!actualProject.startsWith(`${actualRoot}${path.sep}`)) throw new PolicyError("Payload worktree escapes configured root", "POLICY_DENIED");
    const head = (await this.git(["-C", actualProject, "rev-parse", "HEAD"])).trim().toLowerCase();
    if (head !== lock.commit) throw new PolicyError("Payload worktree HEAD differs from lock", "STALE_REVISION");
    const worktreeList = await this.git(["-C", this.sourceRoot, "worktree", "list", "--porcelain"]);
    if (!worktreeList.split(/\n(?=worktree )/).some((entry) => entry.split("\n", 1)[0] === `worktree ${actualProject}`)) {
      throw new PolicyError("Payload worktree is not registered by the pinned source", "STALE_REVISION");
    }
    if (candidateHash) await verifyPayloadCandidateBinding({ payloadRoot: root, payloadWorktree: worktree });
    const lockPath = path.resolve(projectRoot, "pnpm-lock.yaml");
    const actualLock = await fs.realpath(lockPath);
    if (!actualLock.startsWith(`${actualProject}${path.sep}`)) throw new PolicyError("Payload lockfile escapes worktree root", "POLICY_DENIED");
    let runtime;
    try {
      runtime = await runtimeSandbox.run("node", ["--version"], { cwd: actualProject, timeout: 10_000, maxBuffer: 1024 });
    } catch (error) {
      if (error.code === "ENOENT") throw new PolicyError("Docker sandbox is not installed", "SANDBOX_REQUIRED");
      throw error;
    }
    const version = /^v(\d+)\.(\d+)\.(\d+)/.exec(String(runtime.stdout || "").trim());
    if (!version || Number(version[1]) < 24 || Number(version[1]) === 24 && Number(version[2]) < 15) throw new PolicyError("Payload template requires Node 24.15+ in sandbox", "SANDBOX_REQUIRED");
    let pnpm;
    try {
      pnpm = await runtimeSandbox.run("pnpm", ["--version"], { cwd: actualProject, timeout: 10_000, maxBuffer: 1024 });
    } catch (error) {
      if (error.code === "ENOENT" || /executable file not found|not found/i.test(error.stderr || error.message || "")) {
        throw new PolicyError("Payload sandbox image must include pnpm; corepack alone is insufficient offline", "SANDBOX_REQUIRED");
      }
      throw error;
    }
    if (!/^\d+\.\d+\.\d+/.test(String(pnpm.stdout || "").trim())) throw new PolicyError("Payload sandbox pnpm version could not be verified", "SANDBOX_REQUIRED");
    if (!this.pnpmStoreRoot) throw new PolicyError("Payload build requires a prepopulated pnpm store mounted into the sandbox", "SANDBOX_REQUIRED");
    let pnpmStore;
    try {
      pnpmStore = await fs.realpath(this.pnpmStoreRoot);
      if (!(await fs.stat(pnpmStore)).isDirectory()) throw new Error("not a directory");
    } catch {
      throw new PolicyError("Configured Payload pnpm store is missing or not a directory", "SANDBOX_REQUIRED");
    }
    const packageManifest = JSON.parse(await fs.readFile(path.join(actualProject, "package.json"), "utf8"));
    const packageManagerVersion = /^pnpm@(\d+\.\d+\.\d+)(?:\+.*)?$/.exec(String(packageManifest.packageManager || ""))?.[1];
    if (!packageManagerVersion || String(pnpm.stdout || "").trim() !== packageManagerVersion) throw new PolicyError("Payload sandbox pnpm version must match the pinned workspace packageManager", "SANDBOX_REQUIRED");
    const lockHash = crypto.createHash("sha256").update(await fs.readFile(lockPath)).digest("hex");
    let cacheManifest;
    try {
      cacheManifest = JSON.parse(await fs.readFile(path.join(pnpmStore, ".sitepilot-payload-store.json"), "utf8"));
    } catch {
      throw new PolicyError("Payload pnpm store has no valid SitePilot cache manifest", "SANDBOX_REQUIRED");
    }
    if (cacheManifest.schemaVersion !== "sitepilot-pnpm-store-v1" || cacheManifest.sourceCommit !== lock.commit || cacheManifest.lockHash !== lockHash || cacheManifest.pnpmVersion !== packageManagerVersion) {
      throw new PolicyError("Payload pnpm store does not match the pinned source, lockfile and pnpm version", "STALE_REVISION");
    }
    // The store mount must be writable: pnpm 11 opens its SQLite store index
    // (v11/index.db) read-write on every install, so a read-only bind kills
    // `pnpm install --offline` with [ERR_SQLITE_ERROR] (CI run #7, reproduced
    // locally with the pinned pnpm 11.9.0). The install itself stays offline
    // and frozen, and the container keeps --network none, a read-only rootfs
    // and no-new-privileges; only the content-addressed store is writable.
    // Resource caps are sized for a real Next.js build (the 768m default
    // fits the runtime probes, not a webpack compile); the caps themselves
    // stay enforced, and every other sandbox control is unchanged.
    const sandbox = new DockerSandboxRunner({ image: this.image, runner: this.runner, memory: "4g", cpus: "2", writableMounts: [{ hostPath: pnpmStore, containerPath: "/pnpm/store" }] });
    const installer = new LockedDependencyInstaller({ worktreeRoot: root, sandbox, approvedWorkspaceFilters: ["website...", "."] });
    const install = await installer.install({ worktreePath: worktree.repositoryPathRef, packageManager: "pnpm", lockHash: { file: "pnpm-lock.yaml", sha256: lockHash }, workspaceFilters: ["website...", "."], grant });
    const buildRecipe = await applyWebsiteBuildRecipe(actualProject);
    // The build scripts must not pass --store-dir: pnpm 11 rejects it for
    // `run` ("Unknown option: 'store-dir'", CI run #11). The store dir still
    // reaches every pnpm invocation in this sandbox through the
    // npm_config_store_dir env DockerSandboxRunner sets whenever /pnpm/store
    // is mounted.
    const executor = new BuildExecutor({ worktreeRoot: root, sandbox, approvedScripts: {
      "website-dependency-build": { command: "pnpm", args: ["-r", "--filter", "website^...", "--if-present", "run", "build:swc"] },
      // COD-006 fix #11 (user decision 2026-12-06, option A): the website
      // build is the one step with network, and only the two-host font
      // allowlist (network: "font-egress"). Its recipe follows the pinned
      // template's own CI workflow (payload-website-build.yml): webpack
      // instead of Turbopack (whose root inference cannot resolve the
      // pnpm-symlinked next package from templates/website), and the
      // compile phase of `next build` — the phase that parses and bundles
      // every candidate source file, so a genuinely broken candidate is
      // rejected here; full type-checking/static generation stays with
      // the template's own workflow, which runs it against a live
      // database the candidate sandbox deliberately does not have.
      "website-build": { command: "pnpm", args: ["--filter", "website", "build", "--", "--webpack", "--experimental-build-mode", "compile"], network: "font-egress" },
    } });
    const build = await executor.run({ candidateId, worktreePath: worktree.repositoryPathRef, commit: lock.commit, approvedScriptIds: ["website-dependency-build", "website-build"], grant, timeoutMs: 15 * 60 * 1000 });
    return Object.freeze({ candidateId, candidateHash: candidateHash || null, sourceCommit: lock.commit, lockHash, install, build, buildRecipe, buildState: "sandbox_build_passed" });
  }

  async startPreview({ candidateId, candidateHash, worktree, grant, ttlMs = 15 * 60 * 1000 } = {}) {
    if (grant?.level !== "L2") throw new PolicyError("Payload preview requires L2", "POLICY_DENIED");
    if (!candidateId || typeof candidateHash !== "string" || !/^[a-f0-9]{64}$/i.test(candidateHash)) throw new PolicyError("Payload preview requires a bound candidate hash", "STALE_REVISION");
    if (!this.previewNetwork || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(this.previewNetwork) || ["host", "none"].includes(this.previewNetwork)) throw new PolicyError("Payload preview requires an explicitly configured isolated Docker network", "SANDBOX_REQUIRED");
    if (typeof this.previewFetch !== "function") throw new PolicyError("Payload preview readiness probe is not configured", "CONFIG_REQUIRED");
    let networkState;
    try {
      networkState = await this.runner("docker", ["network", "inspect", "--format", "{{.Internal}}|{{index .Labels \"sitepilot.preview\"}}", this.previewNetwork], { timeout: 10_000, maxBuffer: 1024 });
    } catch (error) {
      if (error.code === "ENOENT") throw new PolicyError("Docker sandbox is not installed", "SANDBOX_REQUIRED");
      throw error;
    }
    if (String(networkState?.stdout || networkState || "").trim() !== "true|true") throw new PolicyError("Payload preview Docker network must be Internal=true and labeled sitepilot.preview=true", "SANDBOX_REQUIRED");
    if (!worktree || worktree.baseCommit !== lock.commit || typeof worktree.repositoryPathRef !== "string") throw new PolicyError("Preview requires a pinned Payload worktree", "STALE_REVISION");
    const root = path.resolve(this.worktreeRoot);
    const projectRoot = path.resolve(root, worktree.repositoryPathRef);
    const [actualRoot, actualProject] = await Promise.all([fs.realpath(root), fs.realpath(projectRoot)]);
    if (!actualProject.startsWith(`${actualRoot}${path.sep}`)) throw new PolicyError("Payload worktree escapes configured root", "POLICY_DENIED");
    const head = (await this.git(["-C", actualProject, "rev-parse", "HEAD"])).trim().toLowerCase();
    if (head !== lock.commit) throw new PolicyError("Payload worktree HEAD differs from lock", "STALE_REVISION");
    const worktreeList = await this.git(["-C", this.sourceRoot, "worktree", "list", "--porcelain"]);
    if (!worktreeList.split(/\n(?=worktree )/).some((entry) => entry.split("\n", 1)[0] === `worktree ${actualProject}`)) throw new PolicyError("Payload worktree is not registered by the pinned source", "STALE_REVISION");
    if (candidateHash) await verifyPayloadCandidateBinding({ payloadRoot: root, payloadWorktree: worktree });
    // The preview container's /workspace bind is read-only, so runc
    // cannot create the .next/cache tmpfs mountpoint when it is absent
    // (fresh worktree, or one restored without build output): the run
    // dies with "mkdirat .../website: read-only file system". Create
    // the mountpoint host-side first. The website package lives at
    // templates/website in the pinned monorepo layout (see the build
    // recipe above) — the tmpfs path must match it.
    await fs.mkdir(path.join(actualProject, "templates", "website", ".next", "cache"), { recursive: true });
    const port = await new Promise((resolve, reject) => {
      const probe = net.createServer();
      probe.once("error", reject);
      probe.listen(0, "127.0.0.1", () => {
        const value = probe.address().port;
        probe.close((error) => error ? reject(error) : resolve(value));
      });
    });
    const uid = process.getuid?.();
    const gid = process.getgid?.();
    if (!Number.isInteger(uid) || uid === 0 || !Number.isInteger(gid)) throw new PolicyError("Payload preview runner must be launched by a non-root user", "SANDBOX_REQUIRED");
    const args = [
      "run", "--rm", "--detach", "--network", this.previewNetwork, "--publish", `127.0.0.1:${port}:3000`,
      "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--pids-limit", "128", "--memory", "768m", "--cpus", "1",
      "--user", `${uid}:${gid}`, "--workdir", "/workspace", "--mount", `type=bind,src=${actualProject},dst=/workspace,readonly`, "--tmpfs", "/tmp:rw,nosuid,nodev,size=128m", "--tmpfs", "/workspace/templates/website/.next/cache:rw,nosuid,nodev,size=128m",
      "--env", "HOME=/tmp", "--env", "CI=1", "--env", "NEXT_TELEMETRY_DISABLED=1", this.image,
      "pnpm", "--filter", "website", "exec", "next", "start", "--hostname", "0.0.0.0", "--port", "3000",
    ];
    let containerId;
    try {
      const result = await this.runner("docker", args, { timeout: 30_000, maxBuffer: 4096 });
      containerId = String(result?.stdout || result || "").trim().split(/\s+/)[0];
      if (!/^[a-f0-9]{12,64}$/i.test(containerId)) throw new PolicyError("Payload preview runner returned no container id", "SANDBOX_REQUIRED");
      const baseUrl = `http://127.0.0.1:${port}/`;
      const deadline = Date.now() + 20_000;
      let ready = false;
      while (Date.now() < deadline) {
        try {
          const response = await this.previewFetch(new URL("api/users/me", baseUrl), { redirect: "manual" });
          const contentType = response?.headers?.get?.("content-type") || "";
          if ([200, 401, 403].includes(response?.status) && contentType.includes("application/json")) { ready = true; break; }
        } catch {}
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      if (!ready) throw new PolicyError("Payload preview did not become ready", "SANDBOX_REQUIRED");
      const expiresAt = Date.now() + Math.min(Math.max(Number(ttlMs) || 0, 60_000), 60 * 60 * 1000);
      let stopped = false;
      return Object.freeze({ candidateId, candidateHash, baseUrl, containerId, expiresAt, stop: async () => {
        if (stopped) return;
        stopped = true;
        await this.runner("docker", ["stop", "--time", "5", containerId], { timeout: 15_000, maxBuffer: 4096 }).catch(() => {});
      } });
    } catch (error) {
      if (containerId) await this.runner("docker", ["stop", "--time", "1", containerId], { timeout: 15_000, maxBuffer: 4096 }).catch(() => {});
      throw error;
    }
  }

  async git(args) {
    const result = await this.runner("git", args, { maxBuffer: 16 * 1024 * 1024 });
    return typeof result === "string" ? result : result.stdout || "";
  }
}
