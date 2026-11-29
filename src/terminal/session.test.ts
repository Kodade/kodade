import { describe, expect, it, vi } from "vitest";
import { MockPtyIpc } from "../ipc/mock";
import { toBase64 } from "./base64";
import { TerminalSession, type TermSink } from "./session";

function recordingSink() {
  const chunks: Uint8Array[] = [];
  const sink: TermSink = { write: (d) => chunks.push(d) };
  const text = () => {
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const all = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      all.set(c, off);
      off += c.length;
    }
    return new TextDecoder().decode(all);
  };
  return { sink, chunks, text };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function makeSession(
  ipc: MockPtyIpc,
  sink: TermSink,
  onExit?: (code: number | null) => void,
  onOutput?: () => void,
) {
  return new TerminalSession(ipc, sink, {
    id: "s1",
    cwd: "/repo",
    cols: 80,
    rows: 24,
    onExit,
    onOutput,
  });
}

async function flushUntil(cond: () => boolean) {
  for (let i = 0; i < 20 && !cond(); i++) await Promise.resolve();
  expect(cond()).toBe(true);
}

describe("TerminalSession", () => {
  it("spawns with the given id, cwd, and size", async () => {
    const ipc = new MockPtyIpc();
    const { sink } = recordingSink();
    const s = makeSession(ipc, sink);
    await s.start();

    expect(ipc.spawns).toEqual([{ id: "s1", cwd: "/repo", cols: 80, rows: 24 }]);
    expect(s.state).toBe("live");
  });

  it("routes matching output events to the terminal sink (base64-decoded)", async () => {
    const ipc = new MockPtyIpc();
    const { sink, text } = recordingSink();
    const s = makeSession(ipc, sink);
    await s.start();

    ipc.emitOutput({ id: "s1", data: toBase64("hello\r\n") });
    expect(text()).toBe("hello\r\n");
  });

  it("reports output activity without exposing terminal bytes to the callback", async () => {
    const ipc = new MockPtyIpc();
    const { sink } = recordingSink();
    const onOutput = vi.fn();
    const s = makeSession(ipc, sink, undefined, onOutput);
    await s.start();

    ipc.emitOutput({ id: "s1", data: toBase64("private terminal text") });
    expect(onOutput).toHaveBeenCalledTimes(1);
    expect(onOutput).toHaveBeenCalledWith();
  });

  it("ignores output events for other session ids", async () => {
    const ipc = new MockPtyIpc();
    const { sink, text } = recordingSink();
    const s = makeSession(ipc, sink);
    await s.start();

    ipc.emitOutput({ id: "other", data: toBase64("nope") });
    expect(text()).toBe("");
  });

  it("reassembles multibyte UTF-8 split across two output events", async () => {
    const ipc = new MockPtyIpc();
    const { sink, chunks, text } = recordingSink();
    const s = makeSession(ipc, sink);
    await s.start();

    const bytes = new TextEncoder().encode("héllo");
    ipc.emitOutput({ id: "s1", data: bytesToBase64(bytes.slice(0, 2)) });
    ipc.emitOutput({ id: "s1", data: bytesToBase64(bytes.slice(2)) });

    expect(chunks.length).toBe(2);
    expect(text()).toBe("héllo");
  });

  it("sends input as base64-encoded write calls", async () => {
    const ipc = new MockPtyIpc();
    const { sink } = recordingSink();
    const s = makeSession(ipc, sink);
    await s.start();

    await s.input("echo hi\n");
    expect(ipc.writes).toEqual([{ id: "s1", data: toBase64("echo hi\n") }]);
  });

  it("surfaces command write failures to one-click launch callers", async () => {
    const ipc = new MockPtyIpc();
    const failing = Object.create(ipc) as MockPtyIpc;
    failing.write = () => Promise.reject(new Error("write failed"));
    const { sink } = recordingSink();
    const s = makeSession(failing, sink);
    await s.start();

    await expect(s.command("claude\r")).rejects.toThrow("write failed");
  });

  it("forwards resize with cols/rows to the IPC when live", async () => {
    const ipc = new MockPtyIpc();
    const { sink } = recordingSink();
    const s = makeSession(ipc, sink);
    await s.start();

    await s.resize(120, 40);
    expect(ipc.resizes).toEqual([{ id: "s1", cols: 120, rows: 40 }]);
  });

  it("queues resizes during start and replays only the newest once live", async () => {
    const ipc = new MockPtyIpc();
    ipc.deferSpawn = true;
    const { sink } = recordingSink();
    const s = makeSession(ipc, sink);

    const startP = s.start();
    await flushUntil(() => ipc.spawns.length === 1);
    void s.resize(100, 30);
    void s.resize(120, 40);
    expect(ipc.resizes).toEqual([]);

    ipc.resolveSpawn();
    await startP;
    expect(ipc.resizes).toEqual([{ id: "s1", cols: 120, rows: 40 }]);
  });

  it("queues input during start and flushes it in order once live", async () => {
    const ipc = new MockPtyIpc();
    ipc.deferSpawn = true;
    const { sink } = recordingSink();
    const s = makeSession(ipc, sink);

    const startP = s.start();
    await flushUntil(() => ipc.spawns.length === 1);
    void s.input("claude");
    void s.input("\r");
    expect(ipc.writes).toEqual([]);

    ipc.resolveSpawn();
    await startP;
    expect(ipc.writes).toEqual([{ id: "s1", data: toBase64("claude\r") }]);
  });

  it("a failing startup resize neither aborts start nor loses queued input", async () => {
    const ipc = new MockPtyIpc();
    ipc.deferSpawn = true;
    const flaky = Object.create(ipc) as MockPtyIpc;
    flaky.resize = () => Promise.reject(new Error("resize failed"));
    const { sink } = recordingSink();
    const s = makeSession(flaky, sink);

    const startP = s.start();
    await flushUntil(() => ipc.spawns.length === 1);
    void s.resize(100, 30);
    void s.input("claude\r");

    ipc.resolveSpawn();
    await startP;
    expect(s.state).toBe("live");
    expect(ipc.writes).toEqual([{ id: "s1", data: toBase64("claude\r") }]);
  });

  it("fires onExit for matching exit events", async () => {
    const ipc = new MockPtyIpc();
    const { sink } = recordingSink();
    const onExit = vi.fn();
    const s = makeSession(ipc, sink, onExit);
    await s.start();

    ipc.emitExit({ id: "s1", code: 0 });
    expect(onExit).toHaveBeenCalledWith(0);
    expect(s.state).toBe("exited");
  });

  it("an exit observed mid-start sticks — the session never goes live", async () => {
    const ipc = new MockPtyIpc();
    ipc.deferSpawn = true;
    const { sink } = recordingSink();
    const onExit = vi.fn();
    const s = makeSession(ipc, sink, onExit);

    const startP = s.start();
    await flushUntil(() => ipc.spawns.length === 1);
    ipc.emitExit({ id: "s1", code: 127 });
    ipc.resolveSpawn();
    await startP;

    expect(s.state).toBe("exited");
    expect(onExit).toHaveBeenCalledWith(127);
    await s.resize(100, 30);
    await s.input("x");
    expect(ipc.resizes).toEqual([]);
    expect(ipc.writes).toEqual([]);
  });

  it("dispose during a pending start kills the late-spawned PTY and writes nothing", async () => {
    const ipc = new MockPtyIpc();
    ipc.deferSpawn = true;
    const { sink, text } = recordingSink();
    const s = makeSession(ipc, sink);

    const startP = s.start();
    await flushUntil(() => ipc.spawns.length === 1);
    await s.dispose();
    expect(ipc.kills).toEqual([]);

    ipc.resolveSpawn();
    await startP;

    expect(ipc.kills).toEqual([{ id: "s1" }]);
    expect(s.state).toBe("disposed");
    ipc.emitOutput({ id: "s1", data: toBase64("late") });
    expect(text()).toBe("");
  });

  it("kills the PTY and stops routing events after dispose", async () => {
    const ipc = new MockPtyIpc();
    const { sink, text } = recordingSink();
    const s = makeSession(ipc, sink);
    await s.start();
    await s.dispose();

    expect(ipc.kills).toEqual([{ id: "s1" }]);
    ipc.emitOutput({ id: "s1", data: toBase64("late") });
    expect(text()).toBe("");
  });

  it("dispose before spawn happens never spawns or kills", async () => {
    const ipc = new MockPtyIpc();
    const { sink } = recordingSink();
    const s = makeSession(ipc, sink);

    const startP = s.start();
    await s.dispose();
    await startP;

    expect(ipc.spawns).toEqual([]);
    expect(ipc.kills).toEqual([]);
  });

  it("a failed spawn marks the session exited and fires onExit(null)", async () => {
    const ipc = new MockPtyIpc();
    ipc.failSpawnWith = "no such directory";
    const { sink } = recordingSink();
    const onExit = vi.fn();
    const s = makeSession(ipc, sink, onExit);

    await expect(s.start()).rejects.toBe("no such directory");
    expect(s.state).toBe("exited");
    expect(onExit).toHaveBeenCalledWith(null);
    await s.input("x");
    await s.resize(100, 30);
    expect(ipc.writes).toEqual([]);
    expect(ipc.resizes).toEqual([]);
    await s.dispose();
    expect(ipc.kills).toEqual([]);
  });
});
