import { useEffect, useRef } from "react";
import {
  Group,
  Panel,
  Separator,
  usePanelRef,
  type GroupImperativeHandle,
  type Layout,
  type LayoutChangedMeta,
} from "react-resizable-panels";
import { useStore } from "zustand";
import { EditorPane } from "../EditorPane";
import { WorkspaceFilesPane } from "../WorkspaceFilesPane";
import { appStore, filesStore } from "../../store/appStore";
import { AgentsTab } from "./AgentsTab";
import { CodeTab } from "./CodeTab";
import { TaskTab } from "./TaskTab";
import { KeepAliveTabs, type KeepAliveTab } from "./KeepAliveTabs";
import { WorkspacesSidebar } from "./WorkspacesSidebar";
import { shellTabButtonId, shellTabPanelId } from "./tab-ids";
import {
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  SPLIT_MAX,
  SPLIT_MIN,
} from "./shell-layout";
import { isEditorOpenIntent, panelFlagsFor } from "./editor-activation";

const SEP =
  "w-px cursor-col-resize bg-border transition-colors data-[active]:bg-accent hover:bg-accent";

export function ShellV2() {
  const shellLayout = useStore(appStore, (s) => s.shellLayout);
  const sidebarMode = useStore(appStore, (s) => s.sidebarMode);
  const filesCollapsed = useStore(appStore, (s) => s.filesCollapsed);
  const openTabs = useStore(filesStore, (s) => s.openTabs);
  const filesRef = usePanelRef();
  const sidebarRef = usePanelRef();
  const editorGroupRef = useRef<GroupImperativeHandle | null>(null);
  const shellGroupRef = useRef<GroupImperativeHandle | null>(null);

  const filesPct = shellLayout.editor.filesPct;
  const editorLayout: Layout = {
    editor: round2(100 - filesPct),
    files: filesPct,
  };
  const sidebarPct = shellLayout.sidebarPct;
  const shellLayoutSizes: Layout = {
    sidebar: sidebarPct,
    tabs: round2(100 - sidebarPct),
  };

  useEffect(() => {
    shellGroupRef.current?.setLayout(shellLayoutSizes);
    if (sidebarMode === "rail") return;
    const frame = requestAnimationFrame(() => {
      shellGroupRef.current?.setLayout(shellLayoutSizes);
      sidebarRef.current?.resize(`${sidebarPct}%`);
    });
    return () => cancelAnimationFrame(frame);
  }, [sidebarPct, sidebarMode]);

  const onShellLayoutChanged = (next: Layout, meta: LayoutChangedMeta) => {
    if (!meta.isUserInteraction || sidebarMode === "rail") return;
    const pct = next.sidebar;
    if (typeof pct !== "number" || !Number.isFinite(pct)) return;
    const clamped = round2(Math.min(Math.max(pct, SIDEBAR_MIN), SIDEBAR_MAX));
    const state = appStore.getState();
    if (state.shellLayout.sidebarPct === clamped) return;
    state.setShellLayout({ ...state.shellLayout, sidebarPct: clamped });
  };

  useEffect(() => {
    editorGroupRef.current?.setLayout(editorLayout);
    if (filesCollapsed) return;
    const frame = requestAnimationFrame(() => {
      editorGroupRef.current?.setLayout(editorLayout);
      filesRef.current?.resize(`${filesPct}%`);
    });
    return () => cancelAnimationFrame(frame);
  }, [filesPct, filesCollapsed, shellLayout.activeTab]);

  const onEditorLayoutChanged = (next: Layout, meta: LayoutChangedMeta) => {
    if (!meta.isUserInteraction || filesCollapsed) return;
    const pct = next.files;
    if (typeof pct !== "number" || !Number.isFinite(pct)) return;
    const clamped = round2(Math.min(Math.max(pct, SPLIT_MIN), SPLIT_MAX));
    const state = appStore.getState();
    if (state.shellLayout.editor.filesPct === clamped) return;
    state.setShellLayout({
      ...state.shellLayout,
      editor: { ...state.shellLayout.editor, filesPct: clamped },
    });
  };

  useEffect(() => {
    return filesStore.subscribe((next, prev) => {
      if (!isEditorOpenIntent(next, prev)) return;
      const state = appStore.getState();
      if (state.shellLayout.activeTab === "editor") return;
      state.setShellLayout({ ...state.shellLayout, activeTab: "editor" });
    });
  }, []);

  useEffect(() => {
    const state = appStore.getState();
    const { panels } = state.shellLayout.editor;
    const live = panelFlagsFor(openTabs);
    if (panels.github === live.github && panels.review === live.review) return;
    state.setShellLayout({
      ...state.shellLayout,
      editor: { ...state.shellLayout.editor, panels: live },
    });
  }, [openTabs, shellLayout.editor.panels]);

  const tabs: KeepAliveTab[] = [
    {
      id: "agents",
      render: () => <AgentsTab />,
    },
    {
      id: "code",
      render: (active) => <CodeTab active={active} />,
    },
    {
      id: "task",
      render: () => <TaskTab />,
    },
    {
      id: "editor",
      render: () => (
        <Group
          groupRef={editorGroupRef}
          className="min-h-0 min-w-0 max-w-full flex-1 overflow-hidden"
          defaultLayout={editorLayout}
          onLayoutChanged={onEditorLayoutChanged}
        >
          <Panel id="editor" minSize="20%" collapsible={false}>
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
      ),
    },
  ];

  return (
    <Group
      groupRef={shellGroupRef}
      className="flex min-h-0 min-w-0 max-w-full flex-1 overflow-hidden"
      defaultLayout={shellLayoutSizes}
      onLayoutChanged={onShellLayoutChanged}
    >
      <Panel
        panelRef={sidebarRef}
        id="sidebar"
        minSize={sidebarMode === "rail" ? 44 : `${SIDEBAR_MIN}%`}
        maxSize={sidebarMode === "rail" ? 44 : `${SIDEBAR_MAX}%`}
        disabled={sidebarMode === "rail"}
        collapsible={false}
      >
        <div className="flex h-full flex-col overflow-hidden border-r border-border">
          <WorkspacesSidebar />
        </div>
      </Panel>
      <Separator
        className={SEP}
        disabled={sidebarMode === "rail"}
        disableDoubleClick={sidebarMode === "rail"}
      />
      <Panel id="tabs" minSize="30%" collapsible={false}>
        <KeepAliveTabs
          tabs={tabs}
          activeId={shellLayout.activeTab}
          className="min-w-0 max-w-full flex-1 overflow-hidden"
          panelId={shellTabPanelId}
          labelledBy={shellTabButtonId}
        />
      </Panel>
    </Group>
  );
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
