import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./store/appStore", async () => {
  const { createStore } = await import("zustand/vanilla");
  const { defaultShellLayout } = await import(
    "./components/shell/shell-layout"
  );
  const { MockStorage } = await import("./ipc/mock");
  const { createPersonaStore } = await import("./agents/persona-store");
  const { createAgentsStore } = await import("./agents/agents-store");
  const { createConnectionStore } = await import("./agents/connection-store");
  const { createConnectionsStore } = await import("./agents/connections-store");
  const connectionStore = createConnectionStore({ storage: new MockStorage() });
  const appStore = createStore((set) => ({
    layout: [14, 40, 16, 30],
    sidebarMode: "full",
    filesCollapsed: false,
    shellLayout: defaultShellLayout(),
    shellV2Enabled: true,
    projects: [],
    activeProjectId: null,
    setLayout: vi.fn(),
    setShellLayout: (shellLayout: unknown) => set({ shellLayout }),
    setShellV2Enabled: (shellV2Enabled: boolean) => set({ shellV2Enabled }),
  }));
  const noop = () => undefined;
  return {
    appStore,
    initApp: vi.fn(() => Promise.resolve()),
    sshStore: {},
    filesStore: createStore(() => ({
      openTabs: [],
      activeTab: null,
      openBrowserTab: noop,
      openGithubTab: noop,
      openReviewTab: noop,
    })),
    memoryStore: createStore(() => ({
      loading: false,
      error: null,
      clearError: noop,
    })),
    agentsStore: createAgentsStore({
      store: createPersonaStore({ storage: new MockStorage() }),
    }),
    kodworkStore: createStore(() => ({ tasks: {} })),
    harnessStore: createStore(() => ({
      kodSkills: null,
      kodSkillsError: null,
      loadKodSkills: async () => {},
    })),
    connectionStore,
    connectionsStore: createConnectionsStore({ store: connectionStore }),
  };
});

vi.mock("./components/EditorPane", () => ({ EditorPane: () => <div>editor</div> }));
vi.mock("./components/ProjectsSidebar", () => ({
  ProjectsSidebar: () => <div data-sidebar />,
}));
vi.mock("./components/shell/WorkspacesSidebar", () => ({
  WorkspacesSidebar: () => <div data-sidebar />,
}));
vi.mock("./components/chat/ChatPane", () => ({
  ChatPane: () => <div data-chat />,
}));
vi.mock("./components/TerminalPane", () => ({
  TerminalPane: () => <div data-terminal />,
}));
vi.mock("./components/WorkspaceFilesPane", () => ({
  WorkspaceFilesPane: () => <div>files</div>,
}));
vi.mock("./components/settings/SettingsPage", () => ({
  SettingsPage: () => <div>settings</div>,
}));
vi.mock("./ssh/refresh", () => ({ listenForSshFocusRefresh: vi.fn() }));

vi.mock("react-resizable-panels", async () => {
  const React = await import("react");
  return {
    Group: ({ children }: React.PropsWithChildren) => <div data-group>{children}</div>,
    Panel: ({ children, id }: React.PropsWithChildren<{ id: string }>) => (
      <div data-panel={id}>{children}</div>
    ),
    Separator: () => <div data-separator />,
    usePanelRef: () => ({ current: null }),
  };
});

import App from "./App";

let container: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

describe("App with the v2 shell switched on", () => {
  it("renders the pill switcher and the Code tab's workspace together", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root?.render(<App />));

    const tabs = [
      ...container.querySelectorAll<HTMLButtonElement>('header [role="tab"]'),
    ];
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Agents",
      "Code",
      "Task",
      "Editor",
    ]);

    const code = container.querySelector('[data-tab-id="code"]')!;
    expect(code.getAttribute("data-tab-active")).toBe("true");
    expect(code.querySelector("[data-chat]")).not.toBeNull();
    expect(container.querySelector("[data-sidebar]")).not.toBeNull();

    act(() => tabs[0].click());
    expect(
      container.querySelector<HTMLElement>('[data-tab-id="code"]')!.style
        .display,
    ).toBe("none");
    expect(
      container
        .querySelector('[data-tab-id="agents"]')
        ?.getAttribute("data-tab-active"),
    ).toBe("true");
  });

  it("keeps the pill switcher intact and gives a running task its own tab", async () => {
    const { agentsStore } = await import("./store/appStore");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root?.render(<App />));

    act(() => agentsStore.getState().selectRun("task-1"));
    const { appStore } = await import("./store/appStore");
    act(() =>
      appStore.getState().setShellLayout({
        ...appStore.getState().shellLayout,
        activeTab: "task",
      }),
    );

    const tabs = [
      ...container.querySelectorAll<HTMLButtonElement>('header [role="tab"]'),
    ];
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Agents",
      "Code",
      "Task",
      "Editor",
    ]);
    expect(
      container
        .querySelector('[data-tab-id="task"]')
        ?.getAttribute("data-tab-active"),
    ).toBe("true");

    act(() => tabs[1].click());
    expect(
      container
        .querySelector('[data-tab-id="code"]')
        ?.getAttribute("data-tab-active"),
    ).toBe("true");
    expect(
      container.querySelector<HTMLElement>('[data-tab-id="task"]')!.style
        .display,
    ).toBe("none");

    act(() => tabs[2].click());
    expect(
      container
        .querySelector('[data-tab-id="task"]')
        ?.getAttribute("data-tab-active"),
    ).toBe("true");
    expect(agentsStore.getState().selectedRunTaskId).toBe("task-1");
  });
});
