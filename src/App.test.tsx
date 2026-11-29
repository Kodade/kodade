import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./store/appStore", () => ({
  initApp: vi.fn(() => Promise.resolve()),
  sshStore: {},
}));

vi.mock("./components/TitleBar", () => ({ TitleBar: () => <div>title</div> }));
vi.mock("./components/settings/SettingsPage", () => ({
  SettingsPage: () => <div>settings</div>,
}));
vi.mock("./ssh/refresh", () => ({ listenForSshFocusRefresh: vi.fn() }));
vi.mock("./release/manifest", () => ({
  RELEASE_MANIFEST: {
    profile: "public",
    features: { local: false, voice: false, ssh: false, work: true },
  },
}));
vi.mock("./components/shell/ShellV2", () => ({
  ShellV2: () => <div data-shell-v2 />,
}));

import App from "./App";

let container: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

afterEach(() => {
  if (root) act(() => root?.unmount());
  container?.remove();
  container = null;
  root = null;
});

describe("workspace shell", () => {
  it("clips the layout to the window and renders the tabbed shell as the only layout", () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root?.render(<App />));

    const main = container.querySelector("main")!;
    expect(main.className).toContain("min-w-0");
    expect(main.className).toContain("max-w-full");
    expect(main.className).toContain("overflow-hidden");
    expect(container.querySelectorAll("[data-shell-v2]")).toHaveLength(1);
  });
});
