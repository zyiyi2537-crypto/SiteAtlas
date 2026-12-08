import { PolicyError } from "./core.js";

const HUNK = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@(?: .*)?$/;

// Structural parse of the hunk grammar (headers, line prefixes and
// declared line counts), shared by validateUnifiedDiff and
// applyUnifiedDiff. Proposal-time validation MUST reject every diff
// that execution would reject structurally: before this parse was
// shared, validateUnifiedDiff checked only the envelope, so a diff
// whose context line had lost its single-space prefix was proposed
// and approved, then failed at execution with no product path left
// to supersede it (LANFENG pilot finding F-diff-validation). Only
// source-content matching (context/removal equality, hunk positions
// against the actual file) remains execution-only, because it needs
// the source.
function parseHunks(lines) {
  const hunks = [];
  let position = 2;
  while (position < lines.length) {
    const header = HUNK.exec(lines[position++]);
    if (!header) throw new PolicyError("CodePatch contains malformed unified diff hunk metadata", "SCHEMA_REJECTED");
    const hunk = { oldStart: Number(header[1]), oldCount: Number(header[2]), newStart: Number(header[3]), newCount: Number(header[4]), entries: [] };
    if (!hunk.oldCount || !hunk.newCount || hunk.oldStart < 1 || hunk.newStart < 1) throw new PolicyError("CodePatch hunks must retain at least one source and output line", "SCHEMA_REJECTED");
    let consumedOld = 0;
    let producedNew = 0;
    let sawChange = false;
    while (position < lines.length && !lines[position].startsWith("@@ ")) {
      const line = lines[position++];
      const prefix = line[0];
      const value = line.slice(1);
      if (prefix === " ") {
        consumedOld += 1; producedNew += 1;
      } else if (prefix === "-") {
        consumedOld += 1; sawChange = true;
      } else if (prefix === "+") {
        producedNew += 1; sawChange = true;
      } else throw new PolicyError("CodePatch hunk contains an unsupported line", "SCHEMA_REJECTED");
      if (consumedOld > hunk.oldCount || producedNew > hunk.newCount) throw new PolicyError("CodePatch hunk exceeds its declared bounds", "SCHEMA_REJECTED");
      hunk.entries.push({ prefix, value });
    }
    if (!sawChange || consumedOld !== hunk.oldCount || producedNew !== hunk.newCount) throw new PolicyError("CodePatch hunk line counts do not match its header", "SCHEMA_REJECTED");
    hunks.push(hunk);
    if (hunks.length > 100) throw new PolicyError("CodePatch contains too many hunks", "SCHEMA_REJECTED");
  }
  if (!hunks.length) throw new PolicyError("CodePatch must contain at least one hunk", "SCHEMA_REJECTED");
  return hunks;
}

export function validateUnifiedDiff(diff, filePath) {
  if (typeof diff !== "string" || !diff || diff.length > 64 * 1024 || diff.includes("\0")) throw new PolicyError("CodePatch diff must be bounded text", "SCHEMA_REJECTED");
  const lines = diff.replaceAll("\r\n", "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (lines.length < 4 || lines[0] !== `--- a/${filePath}` || lines[1] !== `+++ b/${filePath}`) throw new PolicyError("CodePatch diff must modify exactly its declared path", "POLICY_DENIED");
  if (lines.some((line) => line.startsWith("diff --git ") || line.startsWith("rename ") || line.startsWith("new file mode ") || line.startsWith("deleted file mode ") || line.startsWith("GIT binary patch") || line.startsWith("\\ "))) throw new PolicyError("CodePatch diff metadata and binary changes are not allowed", "POLICY_DENIED");
  parseHunks(lines);
  return `${lines.join("\n")}\n`;
}

export function applyUnifiedDiff(source, diff, filePath) {
  const normalized = validateUnifiedDiff(diff, filePath);
  if (typeof source !== "string" || source.includes("\0") || !source.endsWith("\n")) throw new PolicyError("CodePatch source must be UTF-8 text ending with a newline", "SOURCE_INVALID");
  const lines = normalized.slice(0, -1).split("\n");
  const hunks = parseHunks(lines);
  const sourceLines = source.slice(0, -1).split("\n");
  const output = [];
  let sourcePosition = 0;
  for (const hunk of hunks) {
    const sourceIndex = hunk.oldStart - 1;
    if (sourceIndex < sourcePosition || sourceIndex > sourceLines.length) throw new PolicyError("CodePatch hunk is outside the current source", "STALE_SOURCE_REVISION");
    output.push(...sourceLines.slice(sourcePosition, sourceIndex));
    sourcePosition = sourceIndex;
    if (hunk.newStart !== output.length + 1) throw new PolicyError("CodePatch hunk output line numbers are inconsistent", "SCHEMA_REJECTED");
    for (const entry of hunk.entries) {
      if (entry.prefix === " ") {
        if (sourceLines[sourcePosition] !== entry.value) throw new PolicyError(`CodePatch context does not match ${filePath}`, "STALE_SOURCE_REVISION");
        output.push(entry.value); sourcePosition += 1;
      } else if (entry.prefix === "-") {
        if (sourceLines[sourcePosition] !== entry.value) throw new PolicyError(`CodePatch removal does not match ${filePath}`, "STALE_SOURCE_REVISION");
        sourcePosition += 1;
      } else {
        output.push(entry.value);
      }
    }
  }
  output.push(...sourceLines.slice(sourcePosition));
  return `${output.join("\n")}\n`;
}
