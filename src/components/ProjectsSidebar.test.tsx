import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectRail } from "./ProjectRail";
import { ProjectsSidebar } from "./ProjectsSidebar";
import { FullWorkspaceSidebar } from "./workspace/FullWorkspaceSidebar";
import { activityModule, appStore, registry } from "../store/appStore";
import { tauriMemory } from "../ipc/memory";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let restoreAppStore: (() => void) | null = null;
let restoreActivityModule: (() => void) | null = null;

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  document
    .querySelectorAll("[data-test-rail-outside]")
    .forEach((node) => node.remove());
  restoreAppStore?.();
  restoreAppStore = null;
  restoreActivityModule?.();
  restoreActivityModule = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function renderSidebar() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const actions = {
    activateSession: vi.fn(),
    setActiveProject: vi.fn(),
    addProject: vi.fn(),
    addSession: vi.fn(),
    renameSession: vi.fn(),
    closeSession: vi.fn(),
    closeWorkspace: vi.fn(),
    clearSettledWorkspaces: vi.fn(),
    setProjectColor: vi.fn(),
    removeProject: vi.fn(),
  };
  await act(async () =>
    root?.render(
      <FullWorkspaceSidebar actions={actions} />,
    ),
  );
  return actions;
}

async function renderStoreBackedRail() {
  const previousState = appStore.getState();
  restoreAppStore = () => appStore.setState(previousState, true);
  appStore.setState({
    projects: [
      {
        id: "rail",
        name: "Rail project",
        path: "/repos/rail",
        color: "teal",
      },
    ],
    sessions: [],
    activeProjectId: null,
    sidebarMode: "rail",
  });
  const railContainer = document.createElement("div");
  container = railContainer;
  document.body.appendChild(railContainer);
  root = createRoot(railContainer);
  await act(async () => root?.render(<ProjectsSidebar />));
  return {
    railContainer,
    opener: railContainer.querySelector<HTMLButtonElement>(
      'button[aria-label="Rail project"]',
    ),
  };
}

async function openRailColorMenu(opener: HTMLButtonElement | null) {
  await act(async () =>
    opener?.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        clientX: 12,
        clientY: 14,
      }),
    ),
  );
}

describe("ProjectsSidebar adaptive workspace seam", () => {
  it("keeps a zero-session project actionable from the KödChat list", async () => {
    const previousState = appStore.getState();
    restoreAppStore = () => appStore.setState(previousState, true);
    vi.spyOn(registry, "open").mockResolvedValue(undefined);
    vi.spyOn(registry, "close").mockResolvedValue(undefined);
    vi.spyOn(tauriMemory, "resolveWorkspace").mockResolvedValue(null);
    await appStore.getState().hydrate().catch(() => undefined);
    appStore.setState({
      projects: [{ id: "archive", name: "Archive", path: "/repos/archive" }],
      sessions: [],
      activeProjectId: null,
      activeSessionByProject: {},
      sidebarMode: "full",
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root?.render(<ProjectsSidebar />));

    const openProject = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Open Archive project"]',
    );
    const projectRow = container?.querySelector<HTMLElement>(
      '[data-workspace-project="archive"]',
    );
    const newChat = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="New chat in Archive"]',
    );
    const remove = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove Archive project"]',
    );

    expect(openProject).not.toBeNull();
    expect(projectRow).not.toBeNull();
    expect(newChat).not.toBeNull();
    expect(remove).not.toBeNull();
    expect(container?.querySelector('[aria-label^="New session"]')).toBeNull();

    await act(async () => {
      openProject?.click();
    });
    expect(appStore.getState().activeProjectId).toBe("archive");

    await act(async () => {
      projectRow?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
    });
    const colorAction = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Project color for Archive"]',
    );
    expect(colorAction).not.toBeNull();
    await act(async () => {
      colorAction?.click();
    });
    await act(async () =>
      container
        ?.querySelector<HTMLButtonElement>('button[aria-label="Teal"]')
        ?.click(),
    );
    expect(appStore.getState().projects[0]?.color).toBe("teal");

    await act(async () => remove?.click());
    expect(appStore.getState().projects).toHaveLength(0);
  });

  it("closes a chat thread from its sidebar row", async () => {
    const previousState = appStore.getState();
    restoreAppStore = () => appStore.setState(previousState, true);
    await appStore.getState().hydrate().catch(() => undefined);
    appStore.setState({
      projects: [{ id: "kodade", name: "Kodade", path: "/repos/kodade" }],
      sessions: [],
      activeProjectId: "kodade",
      activeSessionByProject: {},
      expandedProjects: { kodade: true },
      sidebarMode: "full",
    });
    const threadId = appStore.getState().addChatThread("kodade", "claude");
    expect(threadId).not.toBeNull();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root?.render(<ProjectsSidebar />));

    const close = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Close chat New chat"]',
    );
    expect(close).not.toBeNull();
    await act(async () => close?.click());
    expect(
      appStore.getState().sessions.some((session) => session.id === threadId),
    ).toBe(false);
  });

  it("renders chat projects and threads without terminal status shelves or cards", async () => {
    const previousState = appStore.getState();
    restoreAppStore = () => appStore.setState(previousState, true);
    appStore.setState({
      projects: [{ id: "kodade", name: "Kodade", path: "/repos/kodade" }],
      sessions: [
        { id: "chat", projectId: "kodade", kind: "chat", name: "claude 1" },
        { id: "terminal", projectId: "kodade", workspaceId: "chat", name: "zsh 1" },
      ],
      activeProjectId: "kodade",
      activeSessionByProject: { kodade: "chat" },
      expandedProjects: { kodade: true },
      sidebarMode: "full",
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root?.render(<ProjectsSidebar />));

    expect(container.querySelector('[data-testid="chat-threads"]')).not.toBeNull();
    expect(container.querySelector('[data-workspace-group]')).toBeNull();
    expect(container.querySelector('[data-workspace-session]')).toBeNull();
    expect(container.querySelector('[aria-label^="Clear "]')).toBeNull();
  });

  it("uses a zero-session project disclosure with natural traversal and Escape focus return", async () => {
    const previousState = appStore.getState();
    restoreAppStore = () => appStore.setState(previousState, true);
    appStore.setState({
      projects: [{ id: "archive", name: "Archive", path: "/repos/archive" }],
      sessions: [],
      activeProjectId: null,
      activeSessionByProject: {},
      sidebarMode: "full",
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root?.render(<ProjectsSidebar />));
    const user = userEvent.setup({ document });
    const search = container?.querySelector<HTMLInputElement>(
      'input[aria-label="Search workspaces"]',
    );
    const projectTrigger = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Open Archive project"]',
    );

    expect(search).not.toBeNull();
    expect(projectTrigger).not.toBeNull();
    expect(
      container?.querySelector("#workspace-project-actions-archive"),
    ).toBeNull();

    await act(async () => user.type(search!, "archive"));
    projectTrigger?.focus();
    await act(async () =>
      projectTrigger?.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true }),
      ),
    );
    expect(
      container?.querySelector("#workspace-project-actions-archive"),
    ).not.toBeNull();

    const colorTrigger = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Project color for Archive"]',
    );
    expect(colorTrigger).not.toBeNull();
    expect(colorTrigger?.getAttribute("aria-controls")).toBe(
      "workspace-project-colors-archive",
    );

    await act(async () => user.click(colorTrigger!));
    expect(
      container?.querySelector("#workspace-project-colors-archive"),
    ).not.toBeNull();

    await user.tab();
    expect(document.activeElement).toBe(
      container?.querySelector('button[aria-label="Red"]'),
    );

    await act(async () => user.keyboard("{Escape}"));
    expect(search?.value).toBe("archive");
    expect(
      container?.querySelector("#workspace-project-colors-archive"),
    ).toBeNull();
    expect(
      container?.querySelector("#workspace-project-actions-archive"),
    ).toBeNull();
    expect(document.activeElement).toBe(projectTrigger);
  });

  it("retains the compact project rail, running state, and an icon-only settings entry", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root?.render(
        <ProjectRail
          projects={[{ id: "rail", name: "Rail project", path: "/repos/rail" }]}
          sessions={[
            {
              id: "rail-session",
              projectId: "rail",
              name: "zsh 1",
              autoName: "codex",
            },
          ]}
          activeProjectId="rail"
          appearance="dark"
          onAddProject={async () => undefined}
          onOpenColorMenu={vi.fn()}
        />,
      ),
    );

    expect(container.querySelector('nav[aria-label="Projects"]')).not.toBeNull();
    expect(
      container.querySelector('button[aria-label="Rail project (active)"] .kd-dot-pulse'),
    ).not.toBeNull();
    expect(container.querySelector('button[aria-label="Add project"]')).not.toBeNull();
    const railSettings = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Settings"]',
    );
    expect(railSettings).not.toBeNull();
    expect(railSettings?.textContent).toBe("");
  });

  it("opens the rail color menu from a context event and returns focus on Escape", async () => {
    const { railContainer, opener } = await renderStoreBackedRail();

    expect(opener?.getAttribute("aria-haspopup")).toBe("menu");
    expect(opener?.getAttribute("aria-controls")).toBe(
      "project-color-menu-rail",
    );
    expect(opener?.getAttribute("aria-expanded")).toBe("false");

    await openRailColorMenu(opener);
    const menu = railContainer.querySelector<HTMLElement>(
      '#project-color-menu-rail[role="menu"]',
    );
    const selected = menu?.querySelector<HTMLButtonElement>(
      '[role="menuitemradio"][aria-checked="true"]',
    );
    expect(opener?.getAttribute("aria-expanded")).toBe("true");
    expect(menu).not.toBeNull();
    expect(selected?.getAttribute("aria-label")).toBe("Teal");
    expect(document.activeElement).toBe(selected);

    const user = userEvent.setup({ document });
    const globalKeydown = vi.fn();
    window.addEventListener("keydown", globalKeydown);
    await act(async () => user.keyboard("{Escape}"));
    window.removeEventListener("keydown", globalKeydown);
    expect(railContainer.querySelector('[role="menu"]')).toBeNull();
    expect(opener?.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(opener);
    expect(globalKeydown).not.toHaveBeenCalled();
  });

  it("moves through the rail color menu with arrows, Home, and End", async () => {
    const { opener } = await renderStoreBackedRail();
    await openRailColorMenu(opener);
    const user = userEvent.setup({ document });

    await act(async () => user.keyboard("{ArrowDown}"));
    expect((document.activeElement as HTMLElement).getAttribute("aria-label")).toBe(
      "Blue",
    );
    await act(async () => user.keyboard("{ArrowUp}"));
    expect((document.activeElement as HTMLElement).getAttribute("aria-label")).toBe(
      "Teal",
    );
    await act(async () => user.keyboard("{Home}"));
    expect((document.activeElement as HTMLElement).getAttribute("aria-label")).toBe(
      "Red",
    );
    await act(async () => user.keyboard("{End}"));
    expect((document.activeElement as HTMLElement).getAttribute("aria-label")).toBe(
      "Auto color",
    );
  });

  it("returns focus to the rail project after a keyboard color selection", async () => {
    const { railContainer, opener } = await renderStoreBackedRail();
    await openRailColorMenu(opener);
    const user = userEvent.setup({ document });

    await act(async () => user.keyboard("{ArrowDown}"));
    expect((document.activeElement as HTMLElement).getAttribute("aria-label")).toBe(
      "Blue",
    );
    await act(async () => user.keyboard("{Enter}"));

    expect(railContainer.querySelector('[role="menu"]')).toBeNull();
    expect(appStore.getState().projects[0]?.color).toBe("blue");
    expect(document.activeElement).toBe(opener);
  });

  it("opens the rail color menu from the keyboard and preserves click-away focus", async () => {
    const { railContainer, opener } = await renderStoreBackedRail();
    const outside = document.createElement("button");
    outside.type = "button";
    outside.textContent = "Outside action";
    outside.dataset.testRailOutside = "";
    document.body.appendChild(outside);
    const user = userEvent.setup({ document });

    opener?.focus();
    await act(async () => user.keyboard("{Shift>}{F10}{/Shift}"));
    expect(railContainer.querySelector('[role="menu"]')).not.toBeNull();
    expect(
      (document.activeElement as HTMLElement).getAttribute("aria-label"),
    ).toBe("Teal");

    await act(async () => user.click(outside));
    expect(railContainer.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it("does not mount a projection refresh in rail mode", async () => {
    vi.useFakeTimers();
    const { activityModule } = await import("../store/appStore");
    const view = vi.spyOn(activityModule, "workspaceView");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root?.render(
        <ProjectRail
          projects={[{ id: "rail", name: "Rail", path: "/repos/rail" }]}
          sessions={[]}
          activeProjectId="rail"
          appearance="dark"
          onAddProject={async () => undefined}
          onOpenColorMenu={vi.fn()}
        />,
      ),
    );

    await act(async () => vi.advanceTimersByTime(5_000));
    expect(view).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("adds projects directly and Escape clears workspace search", async () => {
    const actions = await renderSidebar();
    const search = container?.querySelector<HTMLInputElement>(
      'input[aria-label="Search workspaces"]',
    );
    const add = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Add project"]',
    );
    expect(add).not.toBeNull();

    await act(async () => add?.click());
    expect(actions.addProject).toHaveBeenCalledOnce();
    expect(container?.querySelector('[aria-label^="New session"]')).toBeNull();

    await act(async () => {
      if (!search) return;
      setInputValue(search, "codex");
      search.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(search?.value).toBe("");
    expect(container?.querySelector("#workspace-add-actions")).toBeNull();
  });

  it("returns focus to the add trigger after keyboard-opening the project picker", async () => {
    const actions = await renderSidebar();
    const user = userEvent.setup({ document });
    const add = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Add project"]',
    );

    add?.focus();
    await act(async () => user.keyboard("{Enter}"));
    expect(actions.addProject).toHaveBeenCalledOnce();
    expect(actions.addSession).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(add);
  });

  it("returns focus to the add trigger after the native project picker settles", async () => {
    const actions = await renderSidebar();
    const user = userEvent.setup({ document });
    let settlePicker: (() => void) | null = null;
    const picker = new Promise<void>((resolve) => {
      settlePicker = resolve;
    });
    actions.addProject.mockReturnValueOnce(picker);
    const add = container?.querySelector<HTMLButtonElement>(
      'button[aria-label="Add project"]',
    );

    add?.focus();
    await act(async () => user.keyboard("{Enter}"));
    expect(actions.addProject).toHaveBeenCalledOnce();

    await act(async () => settlePicker?.());
    expect(document.activeElement).toBe(add);
  });

  it("shows the remote section only while remote work is in play", async () => {
    const previousState = appStore.getState();
    restoreAppStore = () => appStore.setState(previousState, true);
    appStore.setState({
      projects: [],
      sessions: [],
      activeProjectId: null,
      activeSessionByProject: {},
      sidebarMode: "full",
      remoteTargets: [],
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root?.render(<ProjectsSidebar />));

    const remoteHeading = () =>
      container?.querySelector<HTMLElement>(
        '[aria-label="Remote projects"] h2',
      );
    expect(remoteHeading()).toBeNull();

    await act(async () => {
      appStore.setState({
        sessions: [
          {
            id: "ad-hoc",
            projectId: "local",
            name: "ssh studio 1",
            remote: true,
          },
        ],
      });
    });
    expect(remoteHeading()).toBeNull();

    await act(async () => {
      appStore.setState({
        sessions: [],
        remoteTargets: [{ host: "buildbox", path: "~/code/kodade" }],
      });
    });
    expect(remoteHeading()).not.toBeNull();
    expect(remoteHeading()?.closest("[data-workspace-scroll]")).not.toBeNull();

    const settings = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Settings"]',
    );
    expect(settings?.textContent).toContain("settings");
    expect(settings?.closest("[data-workspace-scroll]")).toBeNull();
    expect(container.querySelector('button[title="about ködade"]')).toBeNull();
  });

  it("does not expose a new-session button for a zero-session project", async () => {
    const previousState = appStore.getState();
    restoreAppStore = () => appStore.setState(previousState, true);
    const project = {
      id: "first-session-workspace",
      name: "First session workspace",
      path: "/repos/first-session-workspace",
    };
    vi.spyOn(registry, "open").mockResolvedValue(undefined);
    vi.spyOn(tauriMemory, "resolveWorkspace").mockResolvedValue(null);
    activityModule.observe({
      type: "project-added",
      at: Date.now(),
      projectId: project.id,
      projectName: project.name,
    });
    restoreActivityModule = () =>
      activityModule.observe({
        type: "project-removed",
        at: Date.now(),
        projectId: project.id,
      });
    appStore.setState({
      projects: [project],
      sessions: [],
      activeProjectId: null,
      activeSessionByProject: {},
      sidebarMode: "full",
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root?.render(<ProjectsSidebar />));
    const openProject = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Open First session workspace project"]',
    );
    const user = userEvent.setup({ document });

    expect(container.querySelector('[aria-label^="New session"]')).toBeNull();
    expect(openProject).not.toBeNull();
    openProject?.focus();
    await act(async () => user.keyboard("{Enter}"));
    expect(document.activeElement).toBe(openProject);
  });
});
