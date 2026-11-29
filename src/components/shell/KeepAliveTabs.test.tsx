import { act, StrictMode, useEffect, useRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ITheme } from "@xterm/xterm";
import { SessionRegistry, type TerminalHandle } from "../../terminal/registry";
import { KeepAliveTabs, type KeepAliveTab } from "./KeepAliveTabs";

let mountedRoots: Root[] = [];
afterEach(() => {
  const roots = mountedRoots;
  mountedRoots = [];
  for (const root of roots) act(() => root.unmount());
  document.body.innerHTML = "";
});

function renderTabs(
  tabs: KeepAliveTab[],
  activeId: string,
  { strict = false }: { strict?: boolean } = {},
) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  mountedRoots.push(root);
  const current = { tabs, activeId };
  const render = (next: Partial<typeof current>) => {
    Object.assign(current, next);
    const tree = (
      <KeepAliveTabs tabs={current.tabs} activeId={current.activeId} />
    );
    act(() => root.render(strict ? <StrictMode>{tree}</StrictMode> : tree));
  };
  render({});
  return {
    host,
    setActive: (id: string) => render({ activeId: id }),
    setTabs: (next: KeepAliveTab[]) => render({ tabs: next }),
  };
}

function wrapperOrder(host: HTMLElement): string[] {
  return [...host.querySelectorAll<HTMLElement>("[data-tab-id]")].map(
    (el) => el.dataset.tabId ?? "",
  );
}

function wrapper(host: HTMLElement, id: string): HTMLElement | null {
  return host.querySelector<HTMLElement>(`[data-tab-id="${id}"]`);
}

function isHidden(el: HTMLElement | null): boolean {
  return !!el && (el.style.display === "none" || el.hasAttribute("hidden"));
}

function fakeFactory() {
  const created: string[] = [];
  const disposed: string[] = [];
  const factory = ({ id }: { id: string; cwd: string }): TerminalHandle => {
    created.push(id);
    return {
      host: document.createElement("div"),
      ready: Promise.resolve(),
      focus: vi.fn(),
      paste: async () => undefined,
      write: async () => undefined,
      bracketedPasteMode: () => false,
      setTheme: (_theme: ITheme) => undefined,
      dispose: async () => void disposed.push(id),
    };
  };
  return { factory, created, disposed };
}

describe("KeepAliveTabs", () => {
  it("mounts a tab once and keeps the same DOM node across switches", () => {
    const mounts: string[] = [];
    const nodes: HTMLElement[] = [];

    function Counted({ label }: { label: string }) {
      const ref = useRef<HTMLDivElement | null>(null);
      useEffect(() => {
        mounts.push(label);
        if (ref.current) nodes.push(ref.current);
      }, [label]);
      return <div ref={ref} data-testid={`content-${label}`} />;
    }

    const tabs: KeepAliveTab[] = [
      { id: "a", render: () => <Counted label="a" /> },
      { id: "b", render: () => <Counted label="b" /> },
    ];
    const { host, setActive } = renderTabs(tabs, "a");
    const first = host.querySelector<HTMLElement>('[data-testid="content-a"]');
    expect(first).not.toBeNull();

    setActive("b");
    setActive("a");
    setActive("b");
    setActive("a");

    expect(mounts).toEqual(["a", "b"]);
    expect(host.querySelector('[data-testid="content-a"]')).toBe(first);
    expect(nodes[0]).toBe(first);
  });

  it("unmounts a tab exactly once when it leaves the tab set", () => {
    const cleanups: string[] = [];
    function Counted({ label }: { label: string }) {
      useEffect(() => () => void cleanups.push(label), [label]);
      return <div data-testid={`content-${label}`} />;
    }
    const tab = (id: string): KeepAliveTab => ({
      id,
      render: () => <Counted label={id} />,
    });
    const tabs = [tab("a"), tab("b")];
    const { host, setActive, setTabs } = renderTabs(tabs, "a");
    setActive("b");

    setTabs([tabs[1]]);
    expect(cleanups).toEqual(["a"]);
    expect(wrapper(host, "a")).toBeNull();
    expect(host.querySelector('[data-testid="content-a"]')).toBeNull();

    setActive("b");
    setTabs([tabs[1]]);
    expect(cleanups).toEqual(["a"]);
    expect(wrapper(host, "b")).not.toBeNull();
  });

  it("keeps wrappers in mount order when the caller reorders tabs", () => {
    const tab = (id: string): KeepAliveTab => ({
      id,
      render: () => <div data-testid={`content-${id}`} />,
    });
    const [a, b, c] = [tab("a"), tab("b"), tab("c")];
    const { host, setActive, setTabs } = renderTabs([a, b, c], "a");
    setActive("b");
    expect(wrapperOrder(host)).toEqual(["a", "b"]);

    const wrapperA = wrapper(host, "a");
    const wrapperB = wrapper(host, "b");
    const previousOfB = wrapperB?.previousSibling;

    setTabs([c, b, a]);
    expect(wrapperOrder(host)).toEqual(["a", "b"]);
    expect(wrapper(host, "a")).toBe(wrapperA);
    expect(wrapper(host, "b")).toBe(wrapperB);
    expect(wrapperB?.previousSibling).toBe(previousOfB);
    expect(previousOfB).toBe(wrapperA);

    setActive("c");
    expect(wrapperOrder(host)).toEqual(["a", "b", "c"]);
  });

  it("passes the active flag to render", () => {
    const seen: Record<string, boolean[]> = { a: [], b: [] };
    const tabs: KeepAliveTab[] = ["a", "b"].map((id) => ({
      id,
      render: (active: boolean) => {
        seen[id].push(active);
        return <div data-testid={`content-${id}`} />;
      },
    }));
    const { setActive } = renderTabs(tabs, "a");
    expect(seen.a.at(-1)).toBe(true);
    expect(seen.b).toEqual([]);

    setActive("b");
    expect(seen.a.at(-1)).toBe(false);
    expect(seen.b.at(-1)).toBe(true);
    setActive("a");
    expect(seen.a.at(-1)).toBe(true);
    expect(seen.b.at(-1)).toBe(false);
  });

  it("behaves under StrictMode double-invocation", () => {
    const mounts: string[] = [];
    function Counted({ label }: { label: string }) {
      useEffect(() => void mounts.push(label), [label]);
      return <div data-testid={`content-${label}`} />;
    }
    const tabs: KeepAliveTab[] = ["a", "b", "c"].map((id) => ({
      id,
      render: () => <Counted label={id} />,
    }));
    const { host, setActive } = renderTabs(tabs, "a", { strict: true });
    setActive("b");
    setActive("a");

    expect(wrapperOrder(host)).toEqual(["a", "b"]);
    expect(host.querySelectorAll('[data-testid="content-a"]')).toHaveLength(1);
    expect(wrapper(host, "c")).toBeNull();
    expect(new Set(mounts)).toEqual(new Set(["a", "b"]));
  });

  it("does not mount a tab that has never been activated", () => {
    const mounts: string[] = [];
    function Counted({ label }: { label: string }) {
      useEffect(() => void mounts.push(label), [label]);
      return <div data-testid={`content-${label}`} />;
    }
    const tabs: KeepAliveTab[] = ["a", "b", "c"].map((id) => ({
      id,
      render: () => <Counted label={id} />,
    }));
    const { host, setActive } = renderTabs(tabs, "a");
    setActive("b");

    expect(mounts).toEqual(["a", "b"]);
    expect(host.querySelector('[data-testid="content-c"]')).toBeNull();
    expect(wrapper(host, "c")).toBeNull();
  });

  it("shows only the active wrapper; inactive wrappers stay in the document", () => {
    const tabs: KeepAliveTab[] = ["a", "b"].map((id) => ({
      id,
      render: () => <div data-testid={`content-${id}`} />,
    }));
    const { host, setActive } = renderTabs(tabs, "a");
    setActive("b");

    const a = wrapper(host, "a");
    const b = wrapper(host, "b");
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(isHidden(a)).toBe(true);
    expect(isHidden(b)).toBe(false);
    expect(document.body.contains(a)).toBe(true);

    setActive("a");
    expect(isHidden(a)).toBe(false);
    expect(isHidden(b)).toBe(true);
    expect(document.body.contains(b)).toBe(true);
  });

  function TerminalTab({
    registry,
    sessionId,
  }: {
    registry: SessionRegistry;
    sessionId: string;
  }) {
    const hostsRef = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
      const container = hostsRef.current;
      if (!container) return;
      registry.sync(container, [sessionId], sessionId);
    }, [registry, sessionId]);
    return (
      <div
        ref={hostsRef}
        data-testid={`hosts-${sessionId}`}
        className="h-full min-h-0"
      />
    );
  }

  function terminalTabs(registry: SessionRegistry): KeepAliveTab[] {
    return [
      {
        id: "term",
        render: () => <TerminalTab registry={registry} sessionId="s1" />,
      },
      { id: "other", render: () => <div data-testid="content-other" /> },
    ];
  }

  it("keeps a registry terminal host alive across repeated tab switches", () => {
    const { factory, disposed } = fakeFactory();
    const registry = new SessionRegistry(factory);
    registry.open("s1", "/tmp");

    const { host, setActive } = renderTabs(terminalTabs(registry), "term");
    const container = host.querySelector<HTMLElement>('[data-testid="hosts-s1"]');
    expect(container).not.toBeNull();
    const terminalHost = container?.firstElementChild as HTMLElement;
    expect(terminalHost).toBeTruthy();
    expect(terminalHost.dataset.terminalSessionId).toBe("s1");

    for (let i = 0; i < 3; i += 1) {
      setActive("other");
      setActive("term");
    }

    expect(host.querySelector('[data-testid="hosts-s1"]')).toBe(container);
    expect(container?.firstElementChild).toBe(terminalHost);
    expect(terminalHost.parentElement).toBe(container);
    expect(document.body.contains(terminalHost)).toBe(true);
    expect(disposed).toEqual([]);
  });

  it("keeps the terminal host attached while its tab is hidden", () => {
    const { factory, disposed } = fakeFactory();
    const registry = new SessionRegistry(factory);
    registry.open("s1", "/tmp");

    const { host, setActive } = renderTabs(terminalTabs(registry), "term");
    const container = host.querySelector<HTMLElement>('[data-testid="hosts-s1"]');
    const terminalHost = container?.firstElementChild as HTMLElement;

    setActive("other");

    expect(isHidden(wrapper(host, "term"))).toBe(true);
    expect(terminalHost.parentElement).toBe(container);
    expect(document.body.contains(terminalHost)).toBe(true);
    expect(terminalHost.style.display).toBe("");
    expect(disposed).toEqual([]);
  });
});
