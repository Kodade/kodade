import { useEffect, useRef } from "react";
import {
  Group,
  Panel,
  Separator,
  type GroupImperativeHandle,
  type Layout,
  type LayoutChangedMeta,
  usePanelRef,
} from "react-resizable-panels";
import { useStore } from "zustand";
import { EditorPane } from "./components/EditorPane";
import { ProjectsSidebar } from "./components/ProjectsSidebar";
import { ChatPane } from "./components/chat/ChatPane";
import { TitleBar } from "./components/TitleBar";
import { WorkspaceFilesPane } from "./components/WorkspaceFilesPane";
import {
  layoutToSizes,
  shouldPersistLayout,
  sizesToRestoredLayout,
  type PanelId,
} from "./components/layout";
import { SettingsPage } from "./components/settings/SettingsPage";
import { ShellV2 } from "./components/shell/ShellV2";
import { appStore, initApp, sshStore } from "./store/appStore";
import { settingsViewStore } from "./store/settingsView";
import { listenForSshFocusRefresh } from "./ssh/refresh";
import { RELEASE_MANIFEST } from "./release/manifest";
import { UpdateNotice } from "./update/UpdateNotice";
import { checkForUpdateOnLaunch } from "./update/updater";

function expandedPanels(
  sidebarMode: "full" | "rail",
  filesCollapsed: boolean,
): PanelId[] {
  const expand: PanelId[] = [];
  if (sidebarMode === "full") expand.push("sidebar");
  if (!filesCollapsed) expand.push("files");
  return expand;
}

const SEP =
  "w-px cursor-col-resize bg-border transition-colors data-[active]:bg-accent hover:bg-accent";

export default function App() {
  useEffect(() => {
    void initApp();
  }, []);

  useEffect(() => {
    checkForUpdateOnLaunch();
  }, []);

  useEffect(
    () =>
      RELEASE_MANIFEST.features.ssh
        ? listenForSshFocusRefresh(sshStore)
        : undefined,
    [],
  );

  const savedLayout = useStore(appStore, (s) => s.layout);
  const sidebarMode = useStore(appStore, (s) => s.sidebarMode);
  const filesCollapsed = useStore(appStore, (s) => s.filesCollapsed);
  const settingsOpen = useStore(settingsViewStore, (s) => s.section !== null);
  const shellV2Enabled = useStore(appStore, (s) => s.shellV2Enabled);
  const shellV2 = RELEASE_MANIFEST.features.shell && shellV2Enabled;
  const groupRef = useRef<GroupImperativeHandle | null>(null);
  const sidebarRef = usePanelRef();
  const filesRef = usePanelRef();

  useEffect(() => {
    const target = sizesToRestoredLayout(
      savedLayout,
      expandedPanels(sidebarMode, filesCollapsed),
    );
    groupRef.current?.setLayout(target);

    if (sidebarMode !== "full" && filesCollapsed) return;
    const frame = requestAnimationFrame(() => {
      groupRef.current?.setLayout(target);
      if (sidebarMode === "full") sidebarRef.current?.resize(`${target.sidebar}%`);
      if (!filesCollapsed) filesRef.current?.resize(`${target.files}%`);
    });
    return () => cancelAnimationFrame(frame);
  }, [savedLayout, sidebarMode, filesCollapsed, shellV2]);

  const onLayoutChanged = (layout: Layout, meta: LayoutChangedMeta) => {
    if (!shouldPersistLayout(meta.isUserInteraction, sidebarMode, filesCollapsed))
      return;
    appStore.getState().setLayout(layoutToSizes(layout));
  };

  return (
    <main className="flex h-full min-h-0 w-full min-w-0 max-w-full flex-col overflow-hidden bg-bg text-text">
      <TitleBar />
      <div className="relative flex min-h-0 min-w-0 max-w-full flex-1 overflow-hidden">
        <div
          className="flex min-h-0 min-w-0 max-w-full flex-1 overflow-hidden"
          inert={settingsOpen}
        >
          {shellV2 ? (
            <ShellV2 />
          ) : (
          <Group
            groupRef={groupRef}
            className="min-h-0 min-w-0 max-w-full flex-1 overflow-hidden"
            defaultLayout={sizesToRestoredLayout(
              savedLayout,
              expandedPanels(sidebarMode, filesCollapsed),
            )}
            onLayoutChanged={onLayoutChanged}
          >
            <Panel
              panelRef={sidebarRef}
              id="sidebar"
              minSize={sidebarMode === "rail" ? 44 : "10%"}
              maxSize={sidebarMode === "rail" ? 44 : undefined}
              disabled={sidebarMode === "rail"}
              collapsible={false}
            >
              <ProjectsSidebar />
            </Panel>
            <Separator
              className={SEP}
              disabled={sidebarMode === "rail"}
              disableDoubleClick={sidebarMode === "rail"}
            />
            <Panel id="terminal" minSize="20%">
              <ChatPane />
            </Panel>
            <Separator className={SEP} />
            <Panel id="editor" minSize="12%" collapsible={false}>
              <EditorPane />
            </Panel>
            <Separator
              className={SEP}
              disabled={filesCollapsed}
              disableDoubleClick={filesCollapsed}
            />
            <Panel
              panelRef={filesRef}
              id="files"
              minSize={filesCollapsed ? 44 : "10%"}
              maxSize={filesCollapsed ? 44 : undefined}
              disabled={filesCollapsed}
              collapsible={false}
            >
              <WorkspaceFilesPane />
            </Panel>
          </Group>
          )}
        </div>
        {settingsOpen && <SettingsPage className="absolute inset-0 z-20" />}
      </div>
      <UpdateNotice />
    </main>
  );
}
