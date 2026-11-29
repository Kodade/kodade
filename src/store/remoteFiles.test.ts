import { describe, expect, it } from "vitest";
import { createRemoteFilesStore } from "./remoteFiles";
import { MockSsh } from "../ipc/mock";
import type { SshExecResult } from "../ipc/contract";

const TARGET = { host: "box", path: "/repo" };

function ok(stdout: string, opts: Partial<SshExecResult> = {}): SshExecResult {
  return { status: 0, stdout, stderr: "", truncated: false, stdoutLossy: false, ...opts };
}

describe("createRemoteFilesStore.listTarget", () => {
  it("happy path: lists a target's tree", async () => {
    const ssh = new MockSsh();
    ssh.execScript.set("find", ok(["D:/repo/src", "F:/repo/src/app.ts"].join("\n")));
    const store = createRemoteFilesStore({ ssh });

    await store.getState().listTarget(TARGET);

    const listing = store.getState().listings["box\0/repo"];
    expect(listing.status).toBe("ready");
    if (listing.status === "ready") {
      expect(listing.listing.nodes.map((n) => n.name)).toEqual(["src"]);
      expect(listing.listing.truncated).toBe(false);
    }
  });

  it("surfaces an unsupported remote when find exits 127 (not found)", async () => {
    const ssh = new MockSsh();
    ssh.execScript.set("find", { status: 127, stdout: "", stderr: "sh: find: not found", truncated: false, stdoutLossy: false });
    const store = createRemoteFilesStore({ ssh });

    await store.getState().listTarget(TARGET);

    expect(store.getState().listings["box\0/repo"]).toEqual({ status: "unsupported" });
  });

  it("surfaces a failed state on a nonzero, non-127 exit", async () => {
    const ssh = new MockSsh();
    ssh.execScript.set("find", { status: 1, stdout: "", stderr: "permission denied", truncated: false, stdoutLossy: false });
    const store = createRemoteFilesStore({ ssh });

    await store.getState().listTarget(TARGET);

    const listing = store.getState().listings["box\0/repo"];
    expect(listing).toEqual({ status: "failed", reason: "permission denied" });
  });

  it("surfaces a failed state on a rejected exec (timeout)", async () => {
    const ssh = new MockSsh();
    ssh.execScript.set("find", "reject");
    ssh.execRejectReason = "ssh_exec timed out after 15000ms";
    const store = createRemoteFilesStore({ ssh });

    await store.getState().listTarget(TARGET);

    expect(store.getState().listings["box\0/repo"]).toEqual({
      status: "failed",
      reason: "ssh_exec timed out after 15000ms",
    });
  });

  it("rejects an invalid host before ever calling exec", async () => {
    const ssh = new MockSsh();
    const store = createRemoteFilesStore({ ssh });

    await store.getState().listTarget({ host: "-oProxyCommand=evil", path: "/repo" });

    expect(ssh.execCalls).toHaveLength(0);
    const listing = store.getState().listings["-oProxyCommand=evil\0/repo"];
    expect(listing.status).toBe("failed");
  });

  it("propagates the ssh_exec truncated flag onto the listing", async () => {
    const ssh = new MockSsh();
    ssh.execScript.set("find", ok("F:/repo/a.txt", { truncated: true }));
    const store = createRemoteFilesStore({ ssh });

    await store.getState().listTarget(TARGET);

    const listing = store.getState().listings["box\0/repo"];
    expect(listing.status).toBe("ready");
    if (listing.status === "ready") expect(listing.listing.truncated).toBe(true);
  });

  it("a stale in-flight list can't clobber a newer refresh (generation guard)", async () => {
    const ssh = new MockSsh();
    ssh.execScript.set("find", ok("F:/repo/a.txt"));
    ssh.execLatencyMs = 20;
    const store = createRemoteFilesStore({ ssh });

    const first = store.getState().listTarget(TARGET);
    ssh.execLatencyMs = 0;
    ssh.execScript.set("find", ok("F:/repo/b.txt"));
    await store.getState().listTarget(TARGET);
    await first;

    const listing = store.getState().listings["box\0/repo"];
    expect(listing.status).toBe("ready");
    if (listing.status === "ready") expect(listing.listing.nodes.map((n) => n.name)).toEqual(["b.txt"]);
  });

  it("clearListing drops the cached entry and invalidates an in-flight probe", async () => {
    const ssh = new MockSsh();
    ssh.execScript.set("find", ok("F:/repo/a.txt"));
    ssh.execLatencyMs = 20;
    const store = createRemoteFilesStore({ ssh });

    const inFlight = store.getState().listTarget(TARGET);
    store.getState().clearListing(TARGET);
    await inFlight;

    expect(store.getState().listings["box\0/repo"]).toBeUndefined();
  });
});

describe("createRemoteFilesStore.fetchPreview", () => {
  it("happy path: fetches and caps preview content", async () => {
    const ssh = new MockSsh();
    ssh.execScript.set("head", ok("console.log('hi')\n"));
    const store = createRemoteFilesStore({ ssh });

    await store.getState().fetchPreview("box", "/repo/a.ts");

    const preview = store.getState().previews["box\0/repo/a.ts"];
    expect(preview).toEqual({ status: "ready", content: "console.log('hi')\n", truncated: false });
  });

  it("sniffs a NUL byte in the first chunk as binary", async () => {
    const ssh = new MockSsh();
    ssh.execScript.set("head", ok("PNG\0\0\0IHDR"));
    const store = createRemoteFilesStore({ ssh });

    await store.getState().fetchPreview("box", "/repo/image.png");

    expect(store.getState().previews["box\0/repo/image.png"]).toEqual({ status: "binary" });
  });

  it("flags truncation when ssh_exec hit its own output cap", async () => {
    const ssh = new MockSsh();
    const store = createRemoteFilesStore({ ssh, previewTimeoutMs: 1000 });
    ssh.execScript.set("head", ok("hello", { truncated: true }));

    await store.getState().fetchPreview("box", "/repo/a.txt");

    const preview = store.getState().previews["box\0/repo/a.txt"];
    expect(preview.status).toBe("ready");
    if (preview.status === "ready") expect(preview.truncated).toBe(true);
  });

  it("asks the remote for a full UTF-8 character past an injected cap", async () => {
    const ssh = new MockSsh();
    ssh.execScript.set("head", ok("abc"));
    const store = createRemoteFilesStore({ ssh, previewByteCap: 8 });

    await store.getState().fetchPreview("box", "/repo/a.txt");

    expect(ssh.execCalls[0].argv).toContain("'12'");
  });

  it("keeps the truncated flag when the remote read ends mid-character", async () => {
    const ssh = new MockSsh();
    const file = new TextEncoder().encode("abcde\u00e9\u2026\u2026");
    ssh.exec = async (_host, argv) => {
      const requested = Number(argv[2].replace(/'/g, ""));
      const read = file.subarray(0, requested);
      const decoded = new TextDecoder("utf-8", { fatal: false }).decode(read).replace(/\ufffd+$/, "");
      return ok(decoded);
    };
    const store = createRemoteFilesStore({ ssh, previewByteCap: 5 });

    await store.getState().fetchPreview("box", "/repo/long.txt");

    expect(store.getState().previews["box\0/repo/long.txt"]).toEqual({
      status: "ready",
      content: "abcde",
      truncated: true,
    });
  });

  it("cuts a preview at the byte cap on a character boundary", async () => {
    const ssh = new MockSsh();
    ssh.execScript.set("head", ok("ab\u00e9\u00e9\u00e9"));
    const store = createRemoteFilesStore({ ssh, previewByteCap: 5 });

    await store.getState().fetchPreview("box", "/repo/accents.txt");

    expect(store.getState().previews["box\0/repo/accents.txt"]).toEqual({
      status: "ready",
      content: "ab\u00e9",
      truncated: true,
    });
  });

  it("does not truncate text that fits the cap in bytes", async () => {
    const ssh = new MockSsh();
    ssh.execScript.set("head", ok("\u00e9\u00e9"));
    const store = createRemoteFilesStore({ ssh, previewByteCap: 4 });

    await store.getState().fetchPreview("box", "/repo/fits.txt");

    expect(store.getState().previews["box\0/repo/fits.txt"]).toEqual({
      status: "ready",
      content: "\u00e9\u00e9",
      truncated: false,
    });
  });

  it("treats output that was not valid UTF-8 as binary instead of showing mangled text", async () => {
    const ssh = new MockSsh();
    ssh.execScript.set("head", ok("caf\ufffd", { stdoutLossy: true }));
    const store = createRemoteFilesStore({ ssh });

    await store.getState().fetchPreview("box", "/repo/latin1.txt");

    expect(store.getState().previews["box\0/repo/latin1.txt"]).toEqual({ status: "binary" });
  });

  it("surfaces a failed state on a nonzero exit", async () => {
    const ssh = new MockSsh();
    ssh.execScript.set("head", { status: 1, stdout: "", stderr: "no such file", truncated: false, stdoutLossy: false });
    const store = createRemoteFilesStore({ ssh });

    await store.getState().fetchPreview("box", "/repo/missing.txt");

    expect(store.getState().previews["box\0/repo/missing.txt"]).toEqual({
      status: "failed",
      reason: "no such file",
    });
  });

  it("clearPreview drops the cached entry and invalidates an in-flight fetch", async () => {
    const ssh = new MockSsh();
    ssh.execScript.set("head", ok("hi"));
    ssh.execLatencyMs = 20;
    const store = createRemoteFilesStore({ ssh });

    const fetch = store.getState().fetchPreview("box", "/repo/a.txt");
    store.getState().clearPreview("box", "/repo/a.txt");
    await fetch;

    expect(store.getState().previews["box\0/repo/a.txt"]).toBeUndefined();
  });
});
