#!/usr/bin/env python3
"""Apply the Lanfeng sandbox MVP patch to a console/server.mjs copy.

Usage: apply-lanfeng-sandbox-patch.py <server.mjs> <sandbox_block.js>

Idempotent: if the LANFENG SANDBOX marker is already present, exits 0
without changes. Every anchor must match exactly once or the script
fails closed without writing (container copy may differ from repo).
"""
import sys

def main() -> int:
    target, block_file = sys.argv[1], sys.argv[2]
    src = open(target, encoding="utf8").read()
    if "LANFENG SANDBOX BEGIN" in src:
        print("already patched, skip")
        return 0
    block = open(block_file, encoding="utf8").read()
    if "LANFENG SANDBOX BEGIN" not in block or "handleSandbox" not in block:
        print("FAIL: block file missing sandbox code"); return 1

    edits = [
        # 1. Insert the sandbox module before handlePreview.
        ("async function handlePreview(req, res, segments) {",
         block + "async function handlePreview(req, res, segments) {"),
        # 2. Router: /api/sandbox/*
        ('if (segments[1] === "projects") return handleProjects(req, res, segments.slice(2), url);',
         'if (segments[1] === "projects") return handleProjects(req, res, segments.slice(2), url);\n'
         '    if (segments[1] === "sandbox") return handleSandbox(req, res, segments.slice(2), url);'),
        # 3. Demo projects: forbidden formal-site actions rejected at API layer.
        ("const project = ownProject(auth, segments[0]);\n  const sub = segments[1];",
         "const project = ownProject(auth, segments[0]);\n  const sub = segments[1];\n"
         "  if (project.kind === \"demo\" && sub && SANDBOX_FORBIDDEN_SUBS.has(sub)) {\n"
         "    assertNotDemoForbidden(project, \"执行该正式站操作\");\n  }\n"
         "  if (project.kind === \"demo\" && !sub && method !== \"GET\") {\n"
         "    assertNotDemoForbidden(project, \"修改或删除沙盒项目\");\n  }"),
        # 4. Dashboard project list excludes demo sandbox.
        ("const projects = db.projects.filter((p) => p.orgId === auth.user.orgId)",
         "const projects = db.projects.filter((p) => p.orgId === auth.user.orgId && p.kind !== \"demo\")"),
        # 5. Entitlement site count excludes demo sandbox.
        ("const sitesUsed = db.projects.filter((pr) => pr.orgId === orgId).length;",
         "const sitesUsed = db.projects.filter((pr) => pr.orgId === orgId && pr.kind !== \"demo\").length;"),
        # 6. publicProject exposes kind.
        ("    id: project.id,\n    orgId: project.orgId,",
         "    id: project.id,\n    kind: project.kind || \"site\",\n    orgId: project.orgId,"),
        # 7. Formal per-site admin rejects demo.
        ("const project = ownProjectBySlug(auth, slug);",
         "const project = ownProjectBySlug(auth, slug);\n"
         "  assertNotDemoForbidden(project, \"使用正式站后台\");"),
        # 8. Inquiry endpoint explicitly rejects demo slugs (403, not 404).
        ("async function handleSiteInquiry(req, res, slug) {",
         "async function handleSiteInquiry(req, res, slug) {\n"
         "  if (db.projects.some((p) => p.slug === slug && p.kind === \"demo\")) {\n"
         "    throw new HttpError(403, \"演示沙盒不接收询盘：岚峰是虚构示例，私有练习沙盒不会公开上线。\");\n  }"),
        # 9. Formal preview route rejects demo (sandbox has its own private preview).
        ("async function handlePreview(req, res, segments) {\n  const auth = requireAuth(req);\n  const project = ownProject(auth, segments[0]);",
         "async function handlePreview(req, res, segments) {\n  const auth = requireAuth(req);\n  const project = ownProject(auth, segments[0]);\n"
         "  assertNotDemoForbidden(project, \"使用正式站预览\");"),
    ]
    for i, (old, new) in enumerate(edits, 1):
        count = src.count(old)
        if count != 1:
            print(f"FAIL anchor {i}: matched {count} times: {old[:80]!r}")
            return 1
        src = src.replace(old, new, 1)
    open(target, "w", encoding="utf8").write(src)
    print(f"patched {target}: {len(edits)} edits applied")
    return 0

if __name__ == "__main__":
    sys.exit(main())
