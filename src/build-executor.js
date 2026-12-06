import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile as nodeExecFile } from "node:child_process";
import { promisify } from "node:util";

import { PolicyError } from "./core.js";

const execFile = promisify(nodeExecFile);
const SANDBOX_OUTPUT_TAIL_CHARS = 4000;
const SHA = /^[0-9a-f]{40}$/i;
const LOCKFILES = new Set(["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lockb"]);
const IMAGE_DIGEST = /^sha256:[0-9a-f]{64}$/i;

function requireSha(value, label) {
  if (typeof value !== "string" || !SHA.test(value)) throw new PolicyError(`${label} requires a full commit SHA`, "REVISION_REQUIRED");
  return value.toLowerCase();
}

async function safeRoot(root, worktreePath) {
  if (!path.isAbsolute(root) || typeof worktreePath !== "string" || path.isAbsolute(worktreePath)) throw new PolicyError("Worktree path must be an internal relative reference", "POLICY_DENIED");
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, worktreePath);
  if (!resolved.startsWith(`${resolvedRoot}${path.sep}`)) throw new PolicyError("Worktree path escapes configured root", "POLICY_DENIED");
  const [actualRoot, actualWorktree] = await Promise.all([fs.realpath(resolvedRoot), fs.realpath(resolved)]);
  if (!actualWorktree.startsWith(`${actualRoot}${path.sep}`)) throw new PolicyError("Worktree resolves outside configured root", "POLICY_DENIED");
  return actualWorktree;
}

function sandboxOutputTail(value) {
  if (typeof value !== "string" || !value) return "";
  return value.length > SANDBOX_OUTPUT_TAIL_CHARS ? value.slice(-SANDBOX_OUTPUT_TAIL_CHARS) : value;
}

// child_process.execFile puts the container's stdout on error.stdout and only
// the command plus stderr in error.message. Container tools (pnpm, node)
// report their real failure on stdout, so a bare execFile error discards the
// only diagnosis. Enrich the error in place: the message gains the stdout
// tail, and the tails are attached as fields so callers can persist them.
function enrichSandboxError(error) {
  const stdoutTail = sandboxOutputTail(error?.stdout);
  const stderrTail = sandboxOutputTail(error?.stderr);
  const enriched = new Error(
    stdoutTail
      ? `${error?.message || "Sandbox command failed"}\n--- sandbox stdout (last ${SANDBOX_OUTPUT_TAIL_CHARS} chars) ---\n${stdoutTail}`
      : (error?.message || "Sandbox command failed"),
  );
  if (error?.code !== undefined) enriched.code = error.code;
  if (error?.stdout !== undefined) enriched.stdout = error.stdout;
  if (error?.stderr !== undefined) enriched.stderr = error.stderr;
  enriched.stdoutTail = stdoutTail;
  enriched.stderrTail = stderrTail;
  return enriched;
}

function normalizeMounts(mounts, label) {
  if (mounts === undefined) return [];
  if (!Array.isArray(mounts)) throw new PolicyError(`Sandbox ${label} mounts must be an array`, "POLICY_DENIED");
  return mounts.map((mount) => {
    if (!mount || typeof mount !== "object" || typeof mount.hostPath !== "string" || !path.isAbsolute(mount.hostPath) || typeof mount.containerPath !== "string" || !path.isAbsolute(mount.containerPath)) {
      throw new PolicyError(`Sandbox ${label} mounts require absolute host and container paths`, "POLICY_DENIED");
    }
    if (mount.containerPath === "/workspace" || mount.containerPath.startsWith("/workspace/")) throw new PolicyError(`Sandbox ${label} mounts cannot shadow the worktree`, "POLICY_DENIED");
    return Object.freeze({ hostPath: path.resolve(mount.hostPath), containerPath: path.posix.normalize(mount.containerPath) });
  });
}

function normalizeReadOnlyMounts(readOnlyMounts) {
  return normalizeMounts(readOnlyMounts, "read-only");
}

export class DockerSandboxRunner {
  // Writable mounts are for host paths the sandboxed tool must write into
  // even though the build is offline and frozen: pnpm 11 keeps its store
  // index in a SQLite database (v11/index.db) and opens it read-write on
  // every install, so a read-only /pnpm/store bind makes `pnpm install
  // --offline` die with [ERR_SQLITE_ERROR] before resolving anything
  // (CI run #7; reproduced locally with the pinned pnpm 11.9.0 and store).
  // The store stays safe to share: packages are content-addressed and
  // verified against the frozen lockfile, install cannot fetch anything new,
  // and the container still runs with no network, a read-only rootfs,
  // no-new-privileges and all capabilities dropped.
  constructor({ image, runner = execFile, memory = "768m", cpus = "1", pids = 128, readOnlyMounts = [], writableMounts = [] } = {}) {
    if (typeof image !== "string" || !/@sha256:[0-9a-f]{64}$/i.test(image) || !IMAGE_DIGEST.test(image.slice(image.lastIndexOf("@") + 1))) {
      throw new PolicyError("Sandbox image must be pinned by sha256 digest", "SANDBOX_REQUIRED");
    }
    this.image = image;
    this.runner = runner;
    this.memory = memory;
    this.cpus = cpus;
    this.pids = pids;
    this.readOnlyMounts = normalizeReadOnlyMounts(readOnlyMounts);
    this.writableMounts = normalizeMounts(writableMounts, "writable");
  }

  async run(command, args, options) {
    const uid = process.getuid?.();
    const gid = process.getgid?.();
    if (!Number.isInteger(uid) || uid === 0 || !Number.isInteger(gid)) throw new PolicyError("Sandbox runner must be launched by a non-root user", "SANDBOX_REQUIRED");
    const dockerArgs = [
      "run", "--rm", "--network", "none", "--read-only", "--cap-drop", "ALL",
      "--security-opt", "no-new-privileges", "--pids-limit", String(this.pids),
      "--memory", this.memory, "--cpus", this.cpus,
      "--user", `${uid}:${gid}`, "--workdir", "/workspace",
      "--mount", `type=bind,src=${options.cwd},dst=/workspace`,
      ...this.readOnlyMounts.flatMap(({ hostPath, containerPath }) => ["--mount", `type=bind,src=${hostPath},dst=${containerPath},readonly`]),
      ...this.writableMounts.flatMap(({ hostPath, containerPath }) => ["--mount", `type=bind,src=${hostPath},dst=${containerPath}`]),
      "--tmpfs", "/tmp:rw,nosuid,nodev,size=128m",
      "--env", "HOME=/tmp", "--env", "CI=1",
      ...([...this.readOnlyMounts, ...this.writableMounts].some(({ containerPath }) => containerPath === "/pnpm/store") ? ["--env", "npm_config_store_dir=/pnpm/store"] : []),
      this.image, command, ...args,
    ];
    try {
      return await this.runner("docker", dockerArgs, {
        timeout: options.timeout,
        maxBuffer: options.maxBuffer,
        // The docker CLI is a host tool, invoked exactly like the warm-up script
        // invokes it (normal HOME, normal PATH). Pointing HOME at a nonexistent
        // directory is an untested deviation from that proven invocation: the
        // CLI resolves its config and credential helpers relative to HOME, and a
        // missing home is the one host-environment difference between this call
        // and the warm-up probes that succeed in CI. Keep the fallback so a
        // process launched without HOME still has a defined value.
        env: { PATH: process.env.PATH || "", HOME: process.env.HOME || "/nonexistent" },
      });
    } catch (error) {
      throw enrichSandboxError(error);
    }
  }
}

export class LockedDependencyInstaller {
  constructor({ worktreeRoot, sandbox, approvedWorkspaceFilters = [] } = {}) {
    if (!worktreeRoot || !path.isAbsolute(worktreeRoot)) throw new PolicyError("Dependency worktree root must be absolute", "POLICY_DENIED");
    this.worktreeRoot = path.resolve(worktreeRoot);
    if (!(sandbox instanceof DockerSandboxRunner)) throw new PolicyError("Dependency installer requires a Docker sandbox runner", "SANDBOX_REQUIRED");
    this.sandbox = sandbox;
    this.approvedWorkspaceFilters = new Set(approvedWorkspaceFilters);
  }

  async install({ worktreePath, packageManager, lockHash, workspaceFilter, workspaceFilters, registryAllowlist = [], grant } = {}) {
    if (grant?.level !== "L2") throw new PolicyError("install_locked_dependencies requires an L2 grant", "POLICY_DENIED");
    const root = await safeRoot(this.worktreeRoot, worktreePath);
    if (!LOCKFILES.has(String(lockHash?.file || ""))) throw new PolicyError("A supported lockfile is required", "LOCKFILE_REQUIRED");
    if (!Array.isArray(registryAllowlist) || registryAllowlist.some((value) => typeof value !== "string" || !/^https:\/\//.test(value))) throw new PolicyError("Registry allowlist must contain HTTPS URLs", "POLICY_DENIED");
    const lockPath = await fs.realpath(path.join(root, lockHash.file));
    if (!lockPath.startsWith(`${root}${path.sep}`)) throw new PolicyError("Lockfile resolves outside worktree", "POLICY_DENIED");
    const lockContent = await fs.readFile(lockPath);
    const actualHash = crypto.createHash("sha256").update(lockContent).digest("hex");
    if (lockHash.sha256 && lockHash.sha256 !== actualHash) throw new PolicyError("Lockfile hash does not match worktree", "STALE_REVISION");
    const filters = workspaceFilters ?? (workspaceFilter ? [workspaceFilter] : []);
    if (!Array.isArray(filters) || filters.some((filter) => typeof filter !== "string" || !this.approvedWorkspaceFilters.has(filter))) throw new PolicyError("Workspace filter is not approved", "POLICY_DENIED");
    if (filters.length && packageManager !== "pnpm") throw new PolicyError("Workspace filters require pnpm", "POLICY_DENIED");
    // --trust-lockfile: pnpm 11 re-verifies a frozen lockfile against its
    // supply-chain policies (minimumReleaseAge publish times, trust evidence)
    // on every install. That verification needs online registry lookups —
    // packuments and the attestations endpoint — whenever its skip record
    // (lockfile-verified.jsonl in the pnpm cache dir) does not match, and the
    // record is keyed to the lockfile's file identity (path + inode + mtime),
    // so a fresh worktree never matches the warm-up source's record. Inside
    // the --network none sandbox the lookups retry until they exhaust and the
    // install dies (CI run #10: hundreds of EAI_AGAIN GET warnings). The flag
    // is pnpm's own escape for "CI runs against an already-verified
    // lockfile": this installer has just verified the worktree lockfile's
    // sha256 against the caller-pinned hash above, the lockfile stays
    // --frozen-lockfile, and the store was populated online by the warm-up
    // step, where the full policy verification did run. Local checks that
    // need no network (integrity, tarball URL binding) are unaffected.
    const pnpmArgs = ["install", ...filters.flatMap((filter) => ["--filter", filter]), "--frozen-lockfile", "--offline", "--ignore-scripts", "--store-dir", "/pnpm/store", "--trust-lockfile"];
    const command = packageManager === "pnpm" ? ["pnpm", pnpmArgs] : packageManager === "npm" ? ["npm", ["ci", "--offline", "--ignore-scripts"]] : packageManager === "yarn" ? ["yarn", ["install", "--immutable", "--immutable-cache", "--mode=skip-builds"]] : null;
    if (!command) throw new PolicyError("Package manager is not approved", "POLICY_DENIED");
    if (packageManager === "pnpm" && ![...this.sandbox.readOnlyMounts, ...this.sandbox.writableMounts].some(({ containerPath }) => containerPath === "/pnpm/store")) {
      throw new PolicyError("Offline pnpm install requires a prepopulated /pnpm/store mount", "SANDBOX_REQUIRED");
    }
    const result = await this.sandbox.run(command[0], command[1], { cwd: root, timeout: 15 * 60 * 1000, maxBuffer: 32 * 1024 * 1024 });
    return { lockfile: lockHash.file, lockfileHash: actualHash, packageManager, workspaceFilters: filters, registryAllowlist, output: result.stdout || "" };
  }
}

export class BuildExecutor {
  constructor({ worktreeRoot, approvedScripts = {}, sandbox } = {}) {
    if (!worktreeRoot || !path.isAbsolute(worktreeRoot)) throw new PolicyError("Build worktree root must be absolute", "POLICY_DENIED");
    this.worktreeRoot = path.resolve(worktreeRoot);
    this.approvedScripts = new Map(Object.entries(approvedScripts));
    if (!(sandbox instanceof DockerSandboxRunner)) throw new PolicyError("BuildExecutor requires a Docker sandbox runner", "SANDBOX_REQUIRED");
    this.sandbox = sandbox;
  }

  async run({ candidateId, worktreePath, commit, approvedScriptIds = [], grant, timeoutMs = 120000 } = {}) {
    if (grant?.level !== "L2") throw new PolicyError("run_build_and_tests requires an L2 grant", "POLICY_DENIED");
    if (!candidateId) throw new PolicyError("candidate_id is required", "INVALID_INPUT");
    const verifiedCommit = requireSha(commit, "Build commit");
    const root = await safeRoot(this.worktreeRoot, worktreePath);
    if (!Array.isArray(approvedScriptIds) || !approvedScriptIds.length) throw new PolicyError("At least one approved script is required", "SCRIPT_NOT_APPROVED");
    const outputs = [];
    for (const scriptId of approvedScriptIds) {
      const script = this.approvedScripts.get(scriptId);
      if (!script || typeof script.command !== "string" || !Array.isArray(script.args)) throw new PolicyError(`Script is not approved: ${scriptId}`, "SCRIPT_NOT_APPROVED");
      if (!/^(pnpm|npm|yarn|node)$/.test(script.command)) throw new PolicyError(`Executable is not approved: ${script.command}`, "SCRIPT_NOT_APPROVED");
      const result = await this.sandbox.run(script.command, script.args, {
        cwd: root,
        timeout: Math.min(Math.max(timeoutMs, 1000), 15 * 60 * 1000),
        maxBuffer: 64 * 1024 * 1024,
      });
      outputs.push({ scriptId, stdout: result.stdout || "", stderr: result.stderr || "", exitCode: 0 });
    }
    const reportHash = crypto.createHash("sha256").update(JSON.stringify({ candidateId, verifiedCommit, outputs })).digest("hex");
    return { candidateId, commit: verifiedCommit, passed: true, scripts: outputs, reportHash, network: "disabled-by-default" };
  }
}
