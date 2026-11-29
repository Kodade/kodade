import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { licenseStore } from "../license";
import { MockSsh, MockStorage } from "../ipc/mock";
import { remoteProjectId } from "../ssh/model";
import { createProjectsStore } from "../store/projects";
import { createRemoteFilesStore } from "../store/remoteFiles";
import { WorkspaceFilesPane } from "./WorkspaceFilesPane";

let container: HTMLDivElement | null;
let root: Root | null;

const realHasFeature = licenseStore.getState().hasFeature;

function grantSshPro(granted: boolean) {
  licenseStore.setState({
    hasFeature: (feature) => (feature === "ssh.pro" ? granted : realHasFeature(feature)),
  });
}

beforeEach(() => {
  grantSshPro(true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  licenseStore.setState({ hasFeature: realHasFeature });
  act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

async function flush() {
  for (let i = 0; i < 5; i++) await act(async () => await Promise.resolve());
}

describe("WorkspaceFilesPane", () => {
  it("shows the active remote project's files in the right files pane", async () => {
    const projectsStore = createProjectsStore({
      storage: new MockStorage(),
      registry: {
        open: () => undefined,
        close: async () => undefined,
        write: () => undefined,
      },
      newId: () => "id-1",
    });
    await projectsStore.getState().hydrate();
    const target = { host: "box", path: "/srv/app" };
    projectsStore.getState().pinRemoteTarget(target);
    await projectsStore.getState().setActiveProject(remoteProjectId(target));

    const ssh = new MockSsh();
    ssh.execScript.set("find", {
      status: 0,
      stdout: "F:/srv/app/README.md",
      stderr: "",
      truncated: false,
      stdoutLossy: false,
    });
    const remoteFilesStore = createRemoteFilesStore({ ssh });
    const opened: Array<{ host: string; path: string }> = [];

    await act(async () =>
      root?.render(
        <WorkspaceFilesPane
          projectsStore={projectsStore}
          remoteFilesStore={remoteFilesStore}
          openRemotePreview={(host, path) => opened.push({ host, path })}
        />,
      ),
    );
    await flush();

    expect(container!.textContent).toContain("files");
    expect(container!.textContent).toContain("box:/srv/app");
    const readme = Array.from(container!.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === "README.md",
    );
    expect(readme).toBeTruthy();
    await act(async () => readme?.click());
    expect(opened).toEqual([{ host: "box", path: "/srv/app/README.md" }]);
    expect(container!.textContent).not.toContain("No project selected");
  });

  it("collapses to a rail with an expand affordance and reopens (issue #8)", async () => {
    const projectsStore = createProjectsStore({
      storage: new MockStorage(),
      registry: {
        open: () => undefined,
        close: async () => undefined,
        write: () => undefined,
      },
      newId: () => "id-1",
    });
    await projectsStore.getState().hydrate();
    projectsStore.getState().setFilesCollapsed(true);

    await act(async () =>
      root?.render(<WorkspaceFilesPane projectsStore={projectsStore} />),
    );
    await flush();

    expect(container!.textContent).not.toContain("No project selected");
    const expand = container!.querySelector<HTMLButtonElement>(
      'button[aria-label="Expand files sidebar"]',
    );
    expect(expand).toBeTruthy();
    expect(expand!.getAttribute("aria-pressed")).toBe("true");

    await act(async () => expand!.click());
    await flush();
    expect(projectsStore.getState().filesCollapsed).toBe(false);
    const collapse = container!.querySelector<HTMLButtonElement>(
      'button[aria-label="Collapse files sidebar"]',
    );
    expect(collapse).toBeTruthy();
  });
});
