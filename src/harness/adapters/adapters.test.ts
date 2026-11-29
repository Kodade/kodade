import { describe, expect, it } from "vitest";
import { MockConfig } from "../../ipc/mock";
import type { ConfigScan, FileRead } from "../../ipc/contract";
import type { ConfigDirEntry } from "../../ipc/contract";
import type { HarnessArtifact, ScanContext } from "../model";
import { scanInventory } from "../scan";
import { createHarnessAdapter } from "./shared";

const MAC: ScanContext = {
  home: "/Users/keith",
  platform: "mac",
  projectRoot: "/Users/keith/proj",
};

const WINDOWS: ScanContext = {
  home: "C:\\Users\\Keith",
  platform: "windows",
  projectRoot: "C:\\Users\\Keith\\proj",
  appDataRoaming: "C:\\Users\\Keith\\AppData\\Roaming",
  appDataLocal: "C:\\Users\\Keith\\AppData\\Local",
};

const WINDOWS_NON_ASCII: ScanContext = {
  home: "C:\\Users\\Keïth",
  platform: "windows",
  projectRoot: "C:\\Users\\Keïth\\proj",
  appDataRoaming: "C:\\Users\\Keïth\\AppData\\Roaming",
  appDataLocal: "C:\\Users\\Keïth\\AppData\\Local",
};

describe("claude adapter detect()", () => {
  it("resolves mac paths for the project scope", async () => {
    const adapter = createHarnessAdapter("claude", new MockConfig());
    const locations = await adapter.detect("project", MAC);
    const byKind = Object.fromEntries(locations.map((l) => [`${l.kind}:${l.path}`, l]));

    expect(locations.map((l) => l.path)).toEqual([
      "/Users/keith/proj/CLAUDE.md",
      "/Users/keith/proj/.claude/skills",
      "/Users/keith/proj/.claude/agents",
      "/Users/keith/proj/.mcp.json",
    ]);
    expect(byKind["mcp-server:/Users/keith/proj/.mcp.json"]).toMatchObject({
      container: "file",
      format: "json",
      mcpKeyPath: "mcpServers",
    });
  });

  it("resolves windows paths with backslash separators", async () => {
    const adapter = createHarnessAdapter("claude", new MockConfig());
    const project = await adapter.detect("project", WINDOWS);
    expect(project.map((l) => l.path)).toEqual([
      "C:\\Users\\Keith\\proj\\CLAUDE.md",
      "C:\\Users\\Keith\\proj\\.claude\\skills",
      "C:\\Users\\Keith\\proj\\.claude\\agents",
      "C:\\Users\\Keith\\proj\\.mcp.json",
    ]);

    const global = await adapter.detect("global", WINDOWS);
    expect(global.map((l) => l.path)).toEqual([
      "C:\\Users\\Keith\\.claude\\CLAUDE.md",
      "C:\\Users\\Keith\\.claude\\skills",
      "C:\\Users\\Keith\\.claude\\agents",
      "C:\\Users\\Keith\\.claude.json",
    ]);
  });
});

describe("codex adapter detect()", () => {
  it("resolves AGENTS.md instructions and the global config.toml mcp location", async () => {
    const adapter = createHarnessAdapter("codex", new MockConfig());
    const project = await adapter.detect("project", MAC);
    expect(project.map((l) => `${l.kind}:${l.path}`)).toEqual([
      "instruction:/Users/keith/proj/AGENTS.md",
      "skill:/Users/keith/proj/.agents/skills",
      "subagent:/Users/keith/proj/.codex/agents",
    ]);

    const global = await adapter.detect("global", MAC);
    expect(global.map((l) => `${l.kind}:${l.path}`)).toEqual([
      "instruction:/Users/keith/.codex/AGENTS.md",
      "skill:/Users/keith/.agents/skills",
      "skill:/Users/keith/.codex/skills",
      "subagent:/Users/keith/.codex/agents",
      "mcp-server:/Users/keith/.codex/config.toml",
    ]);
  });

  it("stays home-relative on Windows — Codex CLI does not use %APPDATA% (M10g)", async () => {
    const adapter = createHarnessAdapter("codex", new MockConfig());
    const global = await adapter.detect("global", WINDOWS);
    expect(global.map((l) => l.path)).toEqual([
      "C:\\Users\\Keith\\.codex\\AGENTS.md",
      "C:\\Users\\Keith\\.agents\\skills",
      "C:\\Users\\Keith\\.codex\\skills",
      "C:\\Users\\Keith\\.codex\\agents",
      "C:\\Users\\Keith\\.codex\\config.toml",
    ]);
  });
});

describe("grok adapter detect()", () => {
  it("resolves shared project instructions and Grok Build compatible skill roots (mac)", async () => {
    const adapter = createHarnessAdapter("grok", new MockConfig());
    const project = await adapter.detect("project", MAC);
    expect(project.map((l) => `${l.kind}:${l.path}`)).toEqual([
      "instruction:/Users/keith/proj/AGENTS.md",
      "instruction:/Users/keith/proj/GROK.md",
      "skill:/Users/keith/proj/.grok/skills",
      "skill:/Users/keith/proj/.claude/skills",
    ]);

    const global = await adapter.detect("global", MAC);
    expect(global.map((l) => `${l.kind}:${l.path}`)).toEqual([
      "instruction:/Users/keith/.grok/GROK.md",
      "skill:/Users/keith/.grok/skills",
      "skill:/Users/keith/.claude/skills",
      "skill:/Users/keith/.agents/skills",
      "mcp-server:/Users/keith/.grok/config.toml",
    ]);
  });

  it("resolves windows paths with backslash separators", async () => {
    const adapter = createHarnessAdapter("grok", new MockConfig());
    const global = await adapter.detect("global", WINDOWS);
    expect(global.map((l) => l.path)).toEqual([
      "C:\\Users\\Keith\\.grok\\GROK.md",
      "C:\\Users\\Keith\\.grok\\skills",
      "C:\\Users\\Keith\\.claude\\skills",
      "C:\\Users\\Keith\\.agents\\skills",
      "C:\\Users\\Keith\\.grok\\config.toml",
    ]);
  });

  it("scans a present GROK.md into an instruction artifact", async () => {
    const config = new MockConfig();
    config.reads.set("/Users/keith/proj/GROK.md", { kind: "text", content: "hi\n" });
    const adapter = createHarnessAdapter("grok", config);
    const inventory = await scanInventory([adapter], "project", MAC, () => 1);
    expect(inventory.artifacts).toEqual([
      expect.objectContaining({ cli: "grok", kind: "instruction", name: "GROK.md" }),
    ]);
  });
});

describe("opencode adapter detect()", () => {
  it("resolves AGENTS.md + opencode.json mcp locations (mac)", async () => {
    const adapter = createHarnessAdapter("opencode", new MockConfig());
    const project = await adapter.detect("project", MAC);
    expect(project.map((l) => `${l.kind}:${l.path}`)).toEqual([
      "instruction:/Users/keith/proj/AGENTS.md",
      "skill:/Users/keith/proj/.opencode/skills",
      "skill:/Users/keith/proj/.claude/skills",
      "skill:/Users/keith/proj/.agents/skills",
      "mcp-server:/Users/keith/proj/opencode.json",
    ]);

    const global = await adapter.detect("global", MAC);
    expect(global.map((l) => `${l.kind}:${l.path}`)).toEqual([
      "instruction:/Users/keith/.config/opencode/AGENTS.md",
      "skill:/Users/keith/.config/opencode/skills",
      "skill:/Users/keith/.claude/skills",
      "skill:/Users/keith/.agents/skills",
      "mcp-server:/Users/keith/.config/opencode/opencode.json",
    ]);
  });

  it("stays home-relative on Windows — opencode's config is ~/.config, not %APPDATA% (M10g)", async () => {
    const adapter = createHarnessAdapter("opencode", new MockConfig());
    const global = await adapter.detect("global", WINDOWS);
    expect(global.map((l) => l.path)).toEqual([
      "C:\\Users\\Keith\\.config\\opencode\\AGENTS.md",
      "C:\\Users\\Keith\\.config\\opencode\\skills",
      "C:\\Users\\Keith\\.claude\\skills",
      "C:\\Users\\Keith\\.agents\\skills",
      "C:\\Users\\Keith\\.config\\opencode\\opencode.json",
    ]);
  });

  it("resolves the Windows global config for a non-ASCII username (M10g)", async () => {
    const adapter = createHarnessAdapter("opencode", new MockConfig());
    const global = await adapter.detect("global", WINDOWS_NON_ASCII);
    expect(global.map((l) => l.path)).toEqual([
      "C:\\Users\\Keïth\\.config\\opencode\\AGENTS.md",
      "C:\\Users\\Keïth\\.config\\opencode\\skills",
      "C:\\Users\\Keïth\\.claude\\skills",
      "C:\\Users\\Keïth\\.agents\\skills",
      "C:\\Users\\Keïth\\.config\\opencode\\opencode.json",
    ]);
  });

  it("project scope stays project-relative on Windows", async () => {
    const adapter = createHarnessAdapter("opencode", new MockConfig());
    const project = await adapter.detect("project", WINDOWS);
    expect(project.map((l) => l.path)).toEqual([
      "C:\\Users\\Keith\\proj\\AGENTS.md",
      "C:\\Users\\Keith\\proj\\.opencode\\skills",
      "C:\\Users\\Keith\\proj\\.claude\\skills",
      "C:\\Users\\Keith\\proj\\.agents\\skills",
      "C:\\Users\\Keith\\proj\\opencode.json",
    ]);
  });

  it("scans the 'mcp' key out of opencode.json", async () => {
    const config = new MockConfig();
    config.reads.set(
      "/Users/keith/proj/opencode.json",
      { kind: "text", content: JSON.stringify({ mcp: { bridgememory: { command: "kodade-mcp" } } }) },
    );
    const adapter = createHarnessAdapter("opencode", config);
    const inventory = await scanInventory([adapter], "project", MAC, () => 1);
    expect(inventory.artifacts).toEqual([
      expect.objectContaining({ cli: "opencode", kind: "mcp-server", name: "bridgememory" }),
    ]);
  });

  it("a shared project AGENTS.md is read by both codex and opencode", async () => {
    const config = new MockConfig();
    config.reads.set("/Users/keith/proj/AGENTS.md", { kind: "text", content: "shared\n" });
    const codex = createHarnessAdapter("codex", config);
    const opencode = createHarnessAdapter("opencode", config);
    const inventory = await scanInventory([codex, opencode], "project", MAC, () => 1);
    expect(inventory.artifacts.map((a) => `${a.cli}:${a.path}`)).toEqual([
      "codex:/Users/keith/proj/AGENTS.md",
      "opencode:/Users/keith/proj/AGENTS.md",
    ]);
  });
});

describe("adapter scan() over a fixture ConfigIpc", () => {
  it("links managed copies through their provenance marker", async () => {
    const config = new MockConfig();
    const markerPath = "/Users/keith/proj/.claude/skills/code-review/.kodade-skill.json";
    config.scans.set("/Users/keith/proj/.claude/skills", {
      status: "listing",
      root: "/Users/keith/proj/.claude/skills",
      entries: [
        {
          name: "code-review",
          path: "/Users/keith/proj/.claude/skills/code-review",
          isDir: true,
          isSymlink: false,
          target: null,
          orphaned: false,
          children: [
            {
              name: "SKILL.md",
              path: "/Users/keith/proj/.claude/skills/code-review/SKILL.md",
              isDir: false,
              isSymlink: false,
              target: null,
              orphaned: false,
              children: null,
            },
            {
              name: ".kodade-skill.json",
              path: markerPath,
              isDir: false,
              isSymlink: false,
              target: null,
              orphaned: false,
              children: null,
            },
          ],
        },
      ],
    });
    config.reads.set(markerPath, {
      kind: "text",
      content: JSON.stringify({
        schemaVersion: 1,
        managedBy: "kodade",
        skillId: "code-review",
        sourceHash: "abc123",
        files: [{ path: "SKILL.md", sha256: "aaa" }],
      }),
    });

    const inventory = await scanInventory(
      [createHarnessAdapter("claude", config)],
      "project",
      MAC,
      () => 1,
    );

    expect(inventory.artifacts).toEqual([
      expect.objectContaining({ canonicalGroupId: "project-skill:code-review:abc123" }),
    ]);
  });

  it("produces a full inventory across instructions, skills, and mcp", async () => {
    const config = new MockConfig();

    config.reads.set("/Users/keith/proj/CLAUDE.md", {
      kind: "text",
      content: "line one\nline two\n",
    } satisfies FileRead);

    const projectSkills: ConfigScan = {
      status: "listing",
      root: "/Users/keith/proj/.claude/skills",
      entries: [
        {
          name: "code-review",
          path: "/Users/keith/proj/.claude/skills/code-review",
          isDir: true,
          isSymlink: false,
          target: null,
          orphaned: false,
          children: [
            {
              name: "SKILL.md",
              path: "/Users/keith/proj/.claude/skills/code-review/SKILL.md",
              isDir: false,
              isSymlink: false,
              target: null,
              orphaned: false,
              children: null,
            },
          ],
        },
        {
          name: "wip.disabled",
          path: "/Users/keith/proj/.claude/skills/wip.disabled",
          isDir: true,
          isSymlink: false,
          target: null,
          orphaned: false,
          children: null,
        },
      ],
    };
    config.scans.set("/Users/keith/proj/.claude/skills", projectSkills);

    config.reads.set("/Users/keith/proj/.mcp.json", {
      kind: "text",
      content: JSON.stringify({ mcpServers: { bridgememory: { command: "kodade-mcp" } } }),
    } satisfies FileRead);

    config.scans.set("/Users/keith/.claude/skills", {
      status: "unreadable",
      root: "/Users/keith/.claude/skills",
      error: "permission denied",
    });

    const claude = createHarnessAdapter("claude", config);
    const inventory = await scanInventory([claude], "project", MAC, () => 999);

    expect(inventory.scannedAt).toBe(999);
    const names = inventory.artifacts.map((a) => `${a.kind}:${a.name}:${a.enabled}`);
    expect(names).toEqual([
      "instruction:CLAUDE.md:true",
      "skill:code-review:true",
      "skill:wip:false",
      "mcp-server:bridgememory:true",
    ]);
    expect(inventory.errors).toEqual([]);

    const globalInventory = await scanInventory([claude], "global", MAC, () => 1000);
    expect(globalInventory.errors).toEqual([
      {
        cli: "claude",
        scope: "global",
        kind: "skill",
        path: "/Users/keith/.claude/skills",
        message: "permission denied",
      },
    ]);
  });

  it("treats missing files and dirs as empty without erroring", async () => {
    const config = new MockConfig();
    const claude = createHarnessAdapter("claude", config);
    const inventory = await scanInventory([claude], "project", MAC, () => 0);
    expect(inventory.artifacts).toEqual([]);
    expect(inventory.errors).toEqual([]);
  });
});

describe("adapter mutation (M10d skills enable/disable)", () => {
  const ROOT = "/Users/keith/proj";
  const SKILLS = "/Users/keith/proj/.claude/skills";

  function dirEntry(name: string, children: ConfigDirEntry[] = []): ConfigDirEntry {
    return {
      name,
      path: `${SKILLS}/${name}`,
      isDir: true,
      isSymlink: false,
      target: null,
      orphaned: false,
      children,
    };
  }

  function skillArtifact(overrides: Partial<HarnessArtifact> = {}): HarnessArtifact {
    return {
      id: "claude:project:skill:code-review",
      cli: "claude",
      scope: "project",
      kind: "skill",
      name: "code-review",
      path: `${SKILLS}/code-review`,
      source: { via: "dir" },
      enabled: true,
      status: "ok",
      detail: { kind: "skill", manifestPath: `${SKILLS}/code-review/SKILL.md` },
      ...overrides,
    };
  }

  it("plan → apply → verify → restore round-trips a dir skill disable", async () => {
    const config = new MockConfig();
    config.scans.set(SKILLS, {
      status: "listing",
      root: SKILLS,
      entries: [dirEntry("code-review")],
    });
    const adapter = createHarnessAdapter("claude", config);
    const artifact = skillArtifact();

    const change = await adapter.plan({
      artifactId: artifact.id,
      action: "disable",
      projectRoot: ROOT,
      artifact,
    });
    expect(change).toMatchObject({
      format: "dir-rename",
      before: `${SKILLS}/code-review`,
      after: `${SKILLS}/code-review.disabled`,
      backupPath: "",
      projectRoot: ROOT,
    });

    const receipt = await adapter.apply(change);
    expect(config.renameCalls).toEqual([
      { path: `${SKILLS}/code-review`, newPath: `${SKILLS}/code-review.disabled`, projectRoot: ROOT },
    ]);
    expect(receipt.hash).toBe("");

    expect(await adapter.verify(receipt)).toEqual({ ok: true });

    await adapter.restore(receipt);
    expect(config.renameCalls[1]).toEqual({
      path: `${SKILLS}/code-review.disabled`,
      newPath: `${SKILLS}/code-review`,
      projectRoot: ROOT,
    });
  });

  it("verifies a single-file skill by content fingerprint, failing on tamper", async () => {
    const config = new MockConfig();
    const path = `${SKILLS}/solo.md`;
    config.scans.set(SKILLS, {
      status: "listing",
      root: SKILLS,
      entries: [
        { name: "solo.md", path, isDir: false, isSymlink: false, target: null, orphaned: false, children: null },
      ],
    });
    config.reads.set(path, { kind: "text", content: "# solo skill\n" });
    const adapter = createHarnessAdapter("claude", config);
    const artifact = skillArtifact({
      id: "claude:project:skill:solo",
      name: "solo",
      path,
      source: { via: "file" },
      detail: { kind: "skill", manifestPath: path },
    });

    const change = await adapter.plan({
      artifactId: artifact.id,
      action: "disable",
      projectRoot: ROOT,
      artifact,
    });
    const receipt = await adapter.apply(change);
    expect(receipt.hash).not.toBe("");
    expect(await adapter.verify(receipt)).toEqual({ ok: true });

    config.reads.set(`${path}.disabled`, { kind: "text", content: "tampered" });
    const tampered = await adapter.verify(receipt);
    expect(tampered.ok).toBe(false);
  });

  it("toggles a symlinked skill via the LINK path, never the target", async () => {
    const config = new MockConfig();
    const link = `${SKILLS}/x-post`;
    config.scans.set(SKILLS, {
      status: "listing",
      root: SKILLS,
      entries: [
        {
          name: "x-post",
          path: link,
          isDir: true,
          isSymlink: true,
          target: "/dotfiles/skills/x-post",
          orphaned: false,
          children: [],
        },
      ],
    });
    const adapter = createHarnessAdapter("claude", config);
    const artifact = skillArtifact({
      id: "claude:project:skill:x-post",
      name: "x-post",
      path: link,
      source: { via: "symlink", target: "/dotfiles/skills/x-post" },
    });

    const change = await adapter.plan({
      artifactId: artifact.id,
      action: "disable",
      projectRoot: ROOT,
      artifact,
    });
    expect(change.before).toBe(link);
    const receipt = await adapter.apply(change);
    expect(config.renameCalls[0]).toEqual({
      path: link,
      newPath: `${link}.disabled`,
      projectRoot: ROOT,
    });
    expect(await adapter.verify(receipt)).toEqual({ ok: true });
  });

  it("verify fails when the rescan doesn't show the rename landing", async () => {
    const config = new MockConfig();
    config.scans.set(SKILLS, { status: "listing", root: SKILLS, entries: [] });
    const adapter = createHarnessAdapter("claude", config);
    const artifact = skillArtifact();

    const change = await adapter.plan({
      artifactId: artifact.id,
      action: "disable",
      projectRoot: ROOT,
      artifact,
    });
    const receipt = await adapter.apply(change);
    const result = await adapter.verify(receipt);
    expect(result.ok).toBe(false);
  });

  it("plan refuses toggling a non-skill kind, and structured actions need a payload", async () => {
    const adapter = createHarnessAdapter("claude", new MockConfig());
    const instruction = skillArtifact({ kind: "instruction", name: "CLAUDE.md" });
    await expect(
      adapter.plan({ artifactId: instruction.id, action: "disable", projectRoot: ROOT, artifact: instruction }),
    ).rejects.toThrow(/only skills and subagents/);
    await expect(
      adapter.plan({ artifactId: "x", action: "add-mcp-server", projectRoot: ROOT }),
    ).rejects.toThrow(/payload/);
    await expect(
      adapter.plan({ artifactId: "x", action: "edit", projectRoot: ROOT }),
    ).rejects.toThrow(/payload/);
  });
});

describe("adapter mutation (M10e MCP safe merge)", () => {
  const ROOT = "/Users/keith/proj";
  const MCP = `${ROOT}/.mcp.json`;

  it("plan → apply → verify → restore round-trips an add into an existing config", async () => {
    const config = new MockConfig();
    const before = '{\n  "mcpServers": {\n    "github": { "command": "gh-mcp" }\n  }\n}\n';
    config.reads.set(MCP, { kind: "text", content: before });
    const adapter = createHarnessAdapter("claude", config);

    const change = await adapter.plan({
      artifactId: "claude:add-mcp:bridgememory",
      action: "add-mcp-server",
      projectRoot: ROOT,
      payload: {
        path: MCP,
        format: "json",
        keyPath: "mcpServers",
        server: { name: "bridgememory", config: { command: "kodade-mcp" } },
      },
    });

    expect(change.format).toBe("json");
    expect(change.touchedKeys).toEqual(["mcpServers.bridgememory"]);
    expect(change.isNewFile).toBe(false);
    expect(change.expectedHash).toMatch(/^[0-9a-f]{64}$/);
    expect(change.after).toContain('"github": { "command": "gh-mcp" }');

    const receipt = await adapter.apply(change);
    expect(config.writeCalls[0]).toMatchObject({
      path: MCP,
      contents: change.after,
      expectedHash: change.expectedHash,
      projectRoot: ROOT,
    });
    expect(receipt.backupPath).not.toBe("");

    expect(await adapter.verify(receipt)).toEqual({ ok: true });

    await adapter.restore(receipt);
    expect(config.restoreCalls[0]).toMatchObject({ path: MCP, projectRoot: ROOT });
  });

  it("creates a new config file and removes its exact bytes on rollback", async () => {
    const config = new MockConfig();
    const adapter = createHarnessAdapter("claude", config);

    const change = await adapter.plan({
      artifactId: "claude:add-mcp:bridgememory",
      action: "add-mcp-server",
      projectRoot: ROOT,
      payload: {
        path: MCP,
        format: "json",
        keyPath: "mcpServers",
        server: { name: "bridgememory", config: { command: "kodade-mcp" } },
      },
    });
    expect(change.isNewFile).toBe(true);
    expect(change.expectedHash).toBe("");

    const receipt = await adapter.apply(change);
    expect(receipt.backupPath).toBe("");
    expect(await adapter.verify(receipt)).toEqual({ ok: true });
    await adapter.restore(receipt);
    expect(config.removeFileCalls).toEqual([
      expect.objectContaining({ path: MCP, projectRoot: ROOT }),
    ]);
    expect(config.reads.has(MCP)).toBe(false);
  });

  it("backs up an exact managed file before removal and restores it on rollback", async () => {
    const config = new MockConfig();
    const managed = '{ "mcpServers": { "kodade-mem": { "command": "kodade-mcp" } } }\n';
    config.reads.set(MCP, { kind: "text", content: managed });
    const adapter = createHarnessAdapter("claude", config);

    const change = await adapter.plan({
      artifactId: "claude:remove-created-config",
      action: "remove-file",
      projectRoot: ROOT,
      payload: { path: MCP, format: "json", expectedText: managed, expectedMissing: false },
    });
    expect(change.fileOperation).toBe("remove");

    const receipt = await adapter.apply(change);
    expect(receipt.backupPath).not.toBe("");
    expect(config.reads.has(MCP)).toBe(false);
    expect(await adapter.verify(receipt)).toEqual({ ok: true });

    await adapter.restore(receipt);
    expect(config.reads.get(MCP)).toEqual({ kind: "text", content: managed });
  });

  it("plan surfaces a corrupt-config abort before any write", async () => {
    const config = new MockConfig();
    config.reads.set(MCP, { kind: "text", content: '{ "mcpServers": { "x": } }' });
    const adapter = createHarnessAdapter("claude", config);
    await expect(
      adapter.plan({
        artifactId: "claude:add-mcp:new",
        action: "add-mcp-server",
        projectRoot: ROOT,
        payload: {
          path: MCP,
          format: "jsonc",
          keyPath: "mcpServers",
          server: { name: "new", config: { command: "x" } },
        },
      }),
    ).rejects.toThrow(/not valid/);
    expect(config.writeCalls).toEqual([]);
  });

  it("verify fails when the written bytes don't match, so the store can restore", async () => {
    const config = new MockConfig();
    config.reads.set(MCP, { kind: "text", content: '{ "mcpServers": {} }' });
    const adapter = createHarnessAdapter("claude", config);
    const change = await adapter.plan({
      artifactId: "claude:add-mcp:svc",
      action: "add-mcp-server",
      projectRoot: ROOT,
      payload: {
        path: MCP,
        format: "json",
        keyPath: "mcpServers",
        server: { name: "svc", config: { command: "svc-mcp" } },
      },
    });
    const receipt = await adapter.apply(change);
    config.reads.set(MCP, { kind: "text", content: "tampered" });
    const result = await adapter.verify(receipt);
    expect(result.ok).toBe(false);
  });
});

describe("adapter mutation (M10e instruction editing)", () => {
  const ROOT = "/Users/keith/proj";
  const CLAUDE = `${ROOT}/CLAUDE.md`;

  function instructionArtifact(): HarnessArtifact {
    return {
      id: "claude:project:instruction:CLAUDE.md",
      cli: "claude",
      scope: "project",
      kind: "instruction",
      name: "CLAUDE.md",
      path: CLAUDE,
      source: { via: "file" },
      enabled: true,
      status: "ok",
      detail: { kind: "instruction", lines: 1, bytes: 6 },
    };
  }

  it("plan → apply → verify writes the new text with an optimistic hash", async () => {
    const config = new MockConfig();
    config.reads.set(CLAUDE, { kind: "text", content: "old\n" });
    const adapter = createHarnessAdapter("claude", config);
    const artifact = instructionArtifact();

    const change = await adapter.plan({
      artifactId: artifact.id,
      action: "edit",
      projectRoot: ROOT,
      artifact,
      payload: { path: CLAUDE, newText: "new content\n" },
    });
    expect(change.format).toBe("markdown");
    expect(change.before).toBe("old\n");
    expect(change.after).toBe("new content\n");
    expect(change.expectedHash).toMatch(/^[0-9a-f]{64}$/);

    const receipt = await adapter.apply(change);
    expect(config.writeCalls[0]).toMatchObject({ path: CLAUDE, contents: "new content\n" });
    expect(await adapter.verify(receipt)).toEqual({ ok: true });
  });

  it("refuses a no-op edit", async () => {
    const config = new MockConfig();
    config.reads.set(CLAUDE, { kind: "text", content: "same\n" });
    const adapter = createHarnessAdapter("claude", config);
    await expect(
      adapter.plan({
        artifactId: "claude:project:instruction:CLAUDE.md",
        action: "edit",
        projectRoot: ROOT,
        payload: { path: CLAUDE, newText: "same\n" },
      }),
    ).rejects.toThrow(/no changes/);
  });
});

describe("adapter mutation (M15 KödSkills directories)", () => {
  const ROOT = "/Users/keith/proj";
  const TARGET = "/Users/keith/.claude/skills/code-review";
  const files = [
    { path: "SKILL.md", contents: "review", sha256: "skill-hash" },
    { path: ".kodskills.json", contents: "{}", sha256: "marker-hash" },
  ];

  it("plan → apply → verify → restore round-trips install and uninstall", async () => {
    const config = new MockConfig();
    const adapter = createHarnessAdapter("claude", config);
    const install = await adapter.plan({
      artifactId: "claude:global:skill:code-review",
      action: "install-skill",
      projectRoot: ROOT,
      payload: {
        skillId: "code-review",
        targetPath: TARGET,
        operation: "install",
        files,
        expectedFiles: null,
      },
    });
    expect(install).toMatchObject({ format: "skill-dir", skillOperation: "install" });
    const installReceipt = await adapter.apply(install);
    expect(await adapter.verify(installReceipt)).toEqual({ ok: true });
    await adapter.restore(installReceipt);
    expect(config.removeDirCalls[0]).toMatchObject({ path: TARGET, keepBackup: false });
    expect((await config.dirSnapshot(TARGET, ROOT)).status).toBe("missing");

    const expectedFiles = files.map(({ path, sha256 }) => ({ path, sha256 }));
    config.dirSnapshots.set(TARGET, { status: "snapshot", path: TARGET, files: expectedFiles });
    const remove = await adapter.plan({
      artifactId: "claude:global:skill:code-review",
      action: "remove-skill",
      projectRoot: ROOT,
      payload: {
        skillId: "code-review",
        targetPath: TARGET,
        operation: "remove",
        expectedFiles,
      },
    });
    const removeReceipt = await adapter.apply(remove);
    expect(await adapter.verify(removeReceipt)).toEqual({ ok: true });
    await adapter.restore(removeReceipt);
    expect(config.restoreDirCalls[0]).toMatchObject({
      path: TARGET,
      backupPath: `${TARGET}.kodade-bak-mock`,
      expectedFiles: null,
      projectRoot: ROOT,
    });
    expect((await config.dirSnapshot(TARGET, ROOT)).status).toBe("snapshot");
  });
});
