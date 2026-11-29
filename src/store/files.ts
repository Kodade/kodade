
import { createStore } from "zustand/vanilla";
import type { FileActivityFact } from "../activity/adapters";
import type { DirEntry, FileRead, FilesIpc, Unlisten } from "../ipc/contract";
import { viewerKind } from "../editor/language";
import { decodeTabs, encodeTab, encodeTabs, tabsEqual, type Tab } from "./tabs";
import { developmentFeatureEnabled } from "../release/manifest";
import {
  nativeBasename,
  nativeDirname,
  nativeEquals,
  nativeIsDescendant,
  nativeJoin,
  normalizeNativeAbsolutePath,
  remapNativePath,
  validateNativeName,
} from "../platform/native-path";

export type FilesDeps = {
  files: FilesIpc;
  onTabsChanged?: (root: string, tabs: string[]) => void;
  onActivity?: (fact: FileActivityFact) => void;
  onBrowserTabClosed?: () => void;
  onRemotePreviewClosed?: (host: string, path: string) => void;
  onRemoteFilesClosed?: (host: string, path: string) => void;
  onFileOpened?: (root: string, path: string) => void;
  onFileSaved?: (root: string, path: string) => void;
  onFileMutated?: (path: string) => void;
  browserEnabled?: () => boolean;
};

export type EditorStatus = "clean" | "dirty" | "saving" | "conflict";
export type EditorMode = "view" | "edit";

export function defaultEditorMode(path: string): EditorMode {
  const base = nativeBasename(path);
  const ext = base.slice(base.lastIndexOf(".") + 1).toLowerCase();
  return ext === "md" || ext === "markdown" ? "view" : "edit";
}

export function isMarkdownFile(path: string): boolean {
  return defaultEditorMode(path) === "view";
}

export type FileEdit = {
  kind: "create" | "rename";
  entryKind: "file" | "dir";
  parent: string;
  target: string | null;
  draft: string;
  error: string | null;
};

type EditorStash = {
  buffer: string;
  savedContent: string;
  status: "dirty" | "conflict";
};

export type FilesState = {
  rootPath: string | null;
  children: Record<string, DirEntry[]>;
  expanded: Record<string, boolean>;
  selectedPath: string | null;
  fileContent: FileRead | null;
  loading: boolean;

  openTabs: Tab[];
  activeTab: Tab | null;
  tabModes: Record<string, EditorMode>;
  openIntentCount: number;

  editorStatus: EditorStatus;
  buffer: string;
  savedContent: string;
  diskContent: string | null;
  saveError: string | null;
  dirtyPaths: Record<string, boolean>;
  deletedOnDisk: boolean;

  filter: string;
  edit: FileEdit | null;
  opError: string | null;

  setRoot(root: string | null): Promise<void>;
  setRemoteScope(projectId: string): Promise<void>;
  toggleDir(path: string): Promise<void>;
  selectFile(path: string): Promise<void>;
  startWatchingChanges(): Promise<Unlisten>;

  setBuffer(text: string): void;
  saveFile(): Promise<void>;
  reloadFromDisk(): void;
  keepMine(): void;

  setFilter(text: string): void;
  refreshAll(): Promise<void>;
  collapseAll(): void;
  beginCreate(parent: string, entryKind: "file" | "dir"): Promise<void>;
  beginRename(entry: DirEntry): void;
  setEditDraft(text: string): void;
  commitEdit(): Promise<void>;
  cancelEdit(): void;
  trashEntry(entry: DirEntry): Promise<void>;
  revealEntry(path: string): Promise<void>;

  closeTab(tab: Tab): void;
  activateTab(tab: Tab): void;
  openGithubTab(): void;
  openBrowserTab(): void;
  openReviewTab(): void;
  openKodworkTab(taskId: string): void;
  openRemoteFilesTab(host: string, path: string): void;
  openRemotePreviewTab(host: string, path: string): void;
  setBrowserUrl(url: string): void;
  cycleTab(direction: 1 | -1): void;
  toggleActiveTabMode(): void;
  restoreTabs(root: string, paths: string[]): Promise<void>;
  getTabsForRoot(root: string): Tab[];
  dropTabsForRoot(root: string): void;
};

export function createFilesStore(deps: FilesDeps) {
  let rootGen = 0;

  const onTabsChanged = deps.onTabsChanged;

  return createStore<FilesState>((set, get) => {
    let lastSaved: { path: string; content: string } | null = null;

    let stash = new Map<string, EditorStash>();
    const stashesByRoot = new Map<string, Map<string, EditorStash>>();
    const activeTabsByRoot = new Map<string, Tab>();
    let selectionGen = 0;

    const saves = new Set<{ path: string; root: string | null }>();

    const pendingOps = new Set<string>();

    let editToken = 0;

    const tabsByRoot = new Map<string, Tab[]>();
    const tabModesByRoot = new Map<string, Record<string, EditorMode>>();

    const browserEnabled =
      deps.browserEnabled ?? (() => developmentFeatureEnabled("browser"));

    let remoteScope: string | null = null;
    const activeRoot = () => get().rootPath ?? remoteScope;

    let suppressOpenIntent = false;

    const openIntent = () =>
      suppressOpenIntent ? {} : { openIntentCount: get().openIntentCount + 1 };

    const syncTabs = () => {
      const root = activeRoot();
      const tabs = root ? (tabsByRoot.get(root) ?? []) : [];
      set({ openTabs: tabs });
      if (root) onTabsChanged?.(root, encodeTabs(tabs));
    };

    const setTabMode = (path: string, mode: EditorMode) => {
      const root = activeRoot();
      if (root) {
        const modes = { ...(tabModesByRoot.get(root) ?? {}), [path]: mode };
        tabModesByRoot.set(root, modes);
        set({ tabModes: modes });
        return;
      }
      set((s) => ({ tabModes: { ...s.tabModes, [path]: mode } }));
    };

    const removeTabMode = (path: string) => {
      const root = activeRoot();
      const modes = { ...(root ? tabModesByRoot.get(root) : get().tabModes) };
      delete modes[path];
      if (root) tabModesByRoot.set(root, modes);
      set({ tabModes: modes });
    };

    const syncDirtyPaths = () => {
      const dirtyPaths: Record<string, boolean> = {};
      for (const p of stash.keys()) {
        if (!viewerKind(p)) dirtyPaths[p] = true;
      }
      set({ dirtyPaths });
    };

    const openText = (content: string) => {
      set({
        editorStatus: "clean",
        buffer: content,
        savedContent: content,
        diskContent: content,
        saveError: null,
        deletedOnDisk: false,
      });
    };

    const isPendingOp = (path: string): boolean => {
      for (const p of pendingOps) {
        if (nativeEquals(path, p) || isUnder(path, p)) return true;
      }
      return false;
    };

    const reconcileOpenFile = async (path: string) => {
      const selection = selectionGen;
      let read: FileRead;
      try {
        read = await deps.files.readFile(path);
      } catch {
        if (selection !== selectionGen || get().selectedPath !== path) return;
        if (isPendingOp(path)) return;
        const s = get();
        if (lastSaved && lastSaved.path === path) lastSaved = null;
        if (s.editorStatus === "dirty" || s.editorStatus === "conflict") {
          set({
            editorStatus: "conflict",
            diskContent: null,
            deletedOnDisk: true,
          });
        } else {
          closeEditor();
        }
        return;
      }
      if (selection !== selectionGen || get().selectedPath !== path) return;
      if (read.kind !== "text") return;
      const disk = read.content;

      if (lastSaved && lastSaved.path === path) {
        const echo = lastSaved.content === disk;
        lastSaved = null;
        if (echo) return;
      }

      const s = get();
      if (disk === s.savedContent && s.editorStatus !== "conflict") return;

      if (
        s.editorStatus === "dirty" ||
        s.editorStatus === "conflict" ||
        s.editorStatus === "saving"
      ) {
        set({
          editorStatus: "conflict",
          diskContent: disk,
          deletedOnDisk: false,
        });
      } else {
        set({
          buffer: disk,
          savedContent: disk,
          diskContent: disk,
          fileContent: read,
          editorStatus: "clean",
          deletedOnDisk: false,
        });
      }
    };

    const closeEditor = () => {
      selectionGen++;
      lastSaved = null;
      const current = get();
      const activeTab =
        current.activeTab?.kind === "file" &&
        current.activeTab.path === current.selectedPath
          ? null
          : current.activeTab;
      set({
        selectedPath: null,
        activeTab,
        fileContent: null,
        loading: false,
        editorStatus: "clean",
        buffer: "",
        savedContent: "",
        diskContent: null,
        saveError: null,
        deletedOnDisk: false,
      });
    };

    const relist = async (dir: string) => {
      if (!(dir in get().children)) return;
      const gen = rootGen;
      try {
        const entries = await deps.files.listDir(dir);
        if (gen !== rootGen) return;
        set((s) => ({ children: { ...s.children, [dir]: entries } }));
      } catch {
        if (gen !== rootGen) return;
        set((s) => {
          const children = { ...s.children };
          const expanded = { ...s.expanded };
          delete children[dir];
          delete expanded[dir];
          return { children, expanded };
        });
      }
    };

    const switchScope = (scope: string | null, remote: boolean) => {
      const oldRoot = activeRoot();
      const old = get();
      if (oldRoot) {
        if (old.activeTab) activeTabsByRoot.set(oldRoot, old.activeTab);
        else activeTabsByRoot.delete(oldRoot);
        if (
          old.selectedPath &&
          old.fileContent?.kind === "text" &&
          (old.editorStatus === "dirty" ||
            old.editorStatus === "conflict" ||
            old.editorStatus === "saving")
        ) {
          stash.set(old.selectedPath, {
            buffer: old.buffer,
            savedContent: old.savedContent,
            status: old.editorStatus === "conflict" ? "conflict" : "dirty",
          });
        }
      }
      rootGen++;
      selectionGen++;
      lastSaved = null;
      remoteScope = remote ? scope : null;
      stash = scope ? (stashesByRoot.get(scope) ?? new Map()) : new Map();
      if (scope) stashesByRoot.set(scope, stash);
      const tabs = scope ? (tabsByRoot.get(scope) ?? []) : [];
      set({
        rootPath: remote ? null : scope,
        children: {},
        expanded: scope && !remote ? { [scope]: true } : {},
        selectedPath: null,
        fileContent: null,
        loading: false,
        editorStatus: "clean",
        buffer: "",
        savedContent: "",
        diskContent: null,
        saveError: null,
        deletedOnDisk: false,
        dirtyPaths: {},
        filter: "",
        edit: null,
        opError: null,
        openTabs: tabs,
        activeTab: null,
        tabModes: scope ? (tabModesByRoot.get(scope) ?? {}) : {},
      });
      syncDirtyPaths();
      const active = scope ? activeTabsByRoot.get(scope) : undefined;
      if (active && tabs.some((tab) => tabsEqual(tab, active)))
        get().activateTab(active);
    };

    return {
      rootPath: null,
      children: {},
      expanded: {},
      selectedPath: null,
      fileContent: null,
      loading: false,
      openTabs: [],
      activeTab: null,
      tabModes: {},
      openIntentCount: 0,
      editorStatus: "clean",
      buffer: "",
      savedContent: "",
      diskContent: "",
      saveError: null,
      dirtyPaths: {},
      deletedOnDisk: false,
      filter: "",
      edit: null,
      opError: null,

      async setRoot(root: string | null) {
        if (get().rootPath === root && remoteScope === null) return;
        switchScope(root, false);
        const gen = rootGen;
        await deps.files.unwatch(gen);
        if (gen !== rootGen || !root) return;
        await deps.files.watch(root, gen);
        if (gen !== rootGen) return;
        try {
          const entries = await deps.files.listDir(root);
          if (gen === rootGen)
            set((s) => ({ children: { ...s.children, [root]: entries } }));
        } catch {}
      },

      async setRemoteScope(projectId: string) {
        if (
          !projectId ||
          (get().rootPath === null && remoteScope === projectId)
        )
          return;
        switchScope(projectId, true);
        const gen = rootGen;
        await deps.files.unwatch(gen);
      },

      async toggleDir(path: string) {
        const isExpanded = !!get().expanded[path];
        if (isExpanded) {
          set((s) => ({ expanded: { ...s.expanded, [path]: false } }));
          return;
        }
        set((s) => ({ expanded: { ...s.expanded, [path]: true } }));
        if (!(path in get().children)) {
          const gen = rootGen;
          try {
            const entries = await deps.files.listDir(path);
            if (gen !== rootGen) return;
            set((s) => ({ children: { ...s.children, [path]: entries } }));
          } catch {}
        }
      },

      async selectFile(path: string) {
        const prev = get();
        if (prev.selectedPath === path) {
          set({ activeTab: { kind: "file", path }, ...openIntent() });
          return;
        }

        const root = prev.rootPath;
        if (root) {
          const tabs = tabsByRoot.get(root) ?? [];
          const fileTab: Tab = { kind: "file", path };
          if (!tabs.some((tab) => tabsEqual(tab, fileTab))) {
            tabsByRoot.set(root, [...tabs, fileTab]);
            syncTabs();
          }
        }
        if (!(path in prev.tabModes)) setTabMode(path, defaultEditorMode(path));
        if (isKnownDir(prev, path)) return;
        const selection = ++selectionGen;
        deps.onActivity?.({ type: "file-opened", root: prev.rootPath });

        if (
          prev.selectedPath !== null &&
          prev.fileContent?.kind === "text" &&
          (prev.editorStatus === "dirty" ||
            prev.editorStatus === "conflict" ||
            prev.editorStatus === "saving")
        ) {
          stash.set(prev.selectedPath, {
            buffer: prev.buffer,
            savedContent: prev.savedContent,
            status: prev.editorStatus === "conflict" ? "conflict" : "dirty",
          });
        }

        lastSaved = null;
        set({
          selectedPath: path,
          activeTab: { kind: "file", path },
          ...openIntent(),
          loading: true,
          fileContent: null,
          editorStatus: "clean",
          buffer: "",
          savedContent: "",
          diskContent: "",
          saveError: null,
          deletedOnDisk: false,
        });
        syncDirtyPaths();
        try {
          const result = await deps.files.readFile(path);
          if (selection !== selectionGen || get().selectedPath !== path) return;
          set({ fileContent: result, loading: false });
          if (root) deps.onFileOpened?.(root, path);
          if (result.kind !== "text") return;

          const saved = stash.get(path);
          if (saved) {
            const disk = result.content;
            let status: EditorStatus;
            if (saved.buffer === disk) {
              status = "clean";
            } else if (
              saved.status === "conflict" ||
              disk !== saved.savedContent
            ) {
              status = "conflict";
            } else {
              status = "dirty";
            }
            if (status === "clean") {
              stash.delete(path);
              openText(disk);
            } else {
              set({
                buffer: saved.buffer,
                savedContent: saved.savedContent,
                diskContent: disk,
                editorStatus: status,
                saveError: null,
                deletedOnDisk: false,
              });
            }
            syncDirtyPaths();
          } else {
            openText(result.content);
          }
        } catch {
          if (selection !== selectionGen || get().selectedPath !== path) return;
          const saved = stash.get(path);
          if (saved) {
            set({
              fileContent: { kind: "text", content: saved.savedContent },
              loading: false,
              buffer: saved.buffer,
              savedContent: saved.savedContent,
              editorStatus: "conflict",
              diskContent: null,
              deletedOnDisk: true,
            });
          } else set({ fileContent: { kind: "binary" }, loading: false });
        }
      },

      async startWatchingChanges() {
        return deps.files.onChanged((e) => {
          const loaded = get().children;
          const dirs = new Set<string>();
          for (const p of e.paths) {
            if (p in loaded) dirs.add(p);
            const parent = parentDir(p);
            if (parent && parent in loaded) dirs.add(parent);
          }
          for (const dir of dirs) void relist(dir);

          const open = get().selectedPath;
          if (open && e.paths.includes(open)) void reconcileOpenFile(open);
        });
      },

      setBuffer(text: string) {
        const s = get();
        if (s.selectedPath === null || s.fileContent?.kind !== "text") return;
        if (s.editorStatus === "conflict") {
          set({ buffer: text });
          return;
        }
        if (text === s.savedContent) {
          stash.delete(s.selectedPath);
          syncDirtyPaths();
        }
        set({
          buffer: text,
          editorStatus: text === s.savedContent ? "clean" : "dirty",
          saveError: null,
        });
      },

      async saveFile() {
        const s = get();
        if (
          s.activeTab?.kind !== "file" ||
          s.activeTab.path !== s.selectedPath ||
          s.fileContent?.kind !== "text"
        )
          return;
        if (s.editorStatus === "saving") return;
        if (s.editorStatus === "conflict") return;
        const path = s.selectedPath;
        const root = s.rootPath;
        const savedBuffer = s.buffer;
        if ([...saves].some((save) => save.root === root && save.path === path))
          return;

        const save = { path, root };
        const saveStash = stash;
        saves.add(save);
        set({ editorStatus: "saving", saveError: null });
        try {
          await deps.files.writeFile(path, savedBuffer);
          deps.onFileMutated?.(path);
          deps.onActivity?.({ type: "file-saved", root });
          const curPath = save.path;
          if (root && curPath) deps.onFileSaved?.(root, curPath);
          if (
            activeRoot() !== root ||
            stash !== saveStash ||
            get().selectedPath !== curPath ||
            get().loading
          ) {
            if (curPath !== null) {
              const stashed = saveStash.get(curPath);
              if (stashed && stashed.buffer === savedBuffer) {
                saveStash.delete(curPath);
              } else if (stashed && stashed.status !== "conflict") {
                saveStash.set(curPath, {
                  ...stashed,
                  savedContent: savedBuffer,
                });
              }
              if (
                activeRoot() === root &&
                stash === saveStash &&
                get().selectedPath === curPath &&
                get().loading
              ) {
                const active = get().activeTab;
                set({ selectedPath: null });
                suppressOpenIntent = true;
                try {
                  void get().selectFile(curPath);
                  if (active && active.kind !== "file") set({ activeTab: active });
                } finally {
                  suppressOpenIntent = false;
                }
              }
              syncDirtyPaths();
            }
            return;
          }
          const now = get();
          if (now.editorStatus === "conflict") return;
          lastSaved = { path: curPath, content: savedBuffer };
          saveStash.delete(curPath);
          set({
            savedContent: savedBuffer,
            diskContent: savedBuffer,
            editorStatus: now.buffer === savedBuffer ? "clean" : "dirty",
            saveError: null,
            fileContent: { kind: "text", content: savedBuffer },
          });
          syncDirtyPaths();
        } catch (err) {
          const curPath = save.path;
          if (
            activeRoot() !== root ||
            stash !== saveStash ||
            get().selectedPath !== curPath ||
            get().loading
          )
            return;
          set({
            editorStatus: "dirty",
            saveError: err instanceof Error ? err.message : String(err),
          });
        } finally {
          saves.delete(save);
        }
      },

      reloadFromDisk() {
        const s = get();
        if (s.editorStatus !== "conflict") return;
        if (s.selectedPath !== null) stash.delete(s.selectedPath);
        if (s.deletedOnDisk || s.diskContent === null) {
          closeEditor();
          syncDirtyPaths();
          return;
        }
        set({
          buffer: s.diskContent,
          savedContent: s.diskContent,
          editorStatus: "clean",
          saveError: null,
          deletedOnDisk: false,
          fileContent: { kind: "text", content: s.diskContent },
        });
        syncDirtyPaths();
      },

      keepMine() {
        const s = get();
        if (s.editorStatus !== "conflict") return;
        if (s.selectedPath !== null) stash.delete(s.selectedPath);
        if (s.deletedOnDisk || s.diskContent === null) {
          set({
            savedContent: "",
            editorStatus: s.buffer === "" ? "clean" : "dirty",
            saveError: null,
            deletedOnDisk: false,
          });
          syncDirtyPaths();
          return;
        }
        set({
          savedContent: s.diskContent,
          editorStatus: s.buffer === s.diskContent ? "clean" : "dirty",
          saveError: null,
        });
        syncDirtyPaths();
      },

      setFilter(text: string) {
        set({ filter: text });
      },

      async refreshAll() {
        const dirs = Object.keys(get().children);
        await Promise.all(dirs.map((d) => relist(d)));
      },

      collapseAll() {
        const root = get().rootPath;
        set({ expanded: root ? { [root]: true } : {} });
      },

      async beginCreate(parent: string, entryKind: "file" | "dir") {
        editToken++;
        if (!get().expanded[parent] || !(parent in get().children)) {
          set((s) => ({ expanded: { ...s.expanded, [parent]: true } }));
          if (!(parent in get().children)) {
            const gen = rootGen;
            try {
              const entries = await deps.files.listDir(parent);
              if (gen !== rootGen) return;
              set((s) => ({ children: { ...s.children, [parent]: entries } }));
            } catch {}
          }
        }
        set({
          edit: {
            kind: "create",
            entryKind,
            parent,
            target: null,
            draft: "",
            error: null,
          },
          opError: null,
        });
      },

      beginRename(entry: DirEntry) {
        editToken++;
        set({
          edit: {
            kind: "rename",
            entryKind: entry.isDir ? "dir" : "file",
            parent: parentDir(entry.path) ?? entry.path,
            target: entry.path,
            draft: entry.name,
            error: null,
          },
          opError: null,
        });
      },

      setEditDraft(text: string) {
        const edit = get().edit;
        if (!edit) return;
        set({
          edit: {
            ...edit,
            draft: text,
            error: validateName(get(), edit, text),
          },
        });
      },

      async commitEdit() {
        const edit = get().edit;
        if (!edit) return;
        const token = editToken;
        const name = edit.draft.trim();
        const error = validateName(get(), edit, edit.draft);
        if (error) {
          if (token !== editToken) return;
          set({ edit: { ...edit, error } });
          return;
        }
        const root = get().rootPath;
        if (!root) return;
        const newPath = joinPath(edit.parent, name);

        const isRename =
          edit.kind === "rename" && !!edit.target && edit.target !== newPath;
        if (isRename && edit.target) pendingOps.add(edit.target);
        try {
          if (edit.kind === "create") {
            if (edit.entryKind === "dir")
              await deps.files.createDir(root, newPath);
            else await deps.files.createFile(root, newPath);
            deps.onFileMutated?.(newPath);
          } else if (isRename && edit.target) {
            await deps.files.rename(root, edit.target, newPath);
            deps.onFileMutated?.(edit.target);
            deps.onFileMutated?.(newPath);
          }
        } catch (err) {
          if (token !== editToken) return;
          set({
            edit: {
              ...edit,
              error: err instanceof Error ? err.message : String(err),
            },
          });
          return;
        } finally {
          if (isRename && edit.target) pendingOps.delete(edit.target);
        }

        if (token !== editToken) return;

        if (isRename && edit.target) {
          followRename(edit.target, newPath);
        }

        set({ edit: null, opError: null });
        await relist(edit.parent);
      },

      cancelEdit() {
        set({ edit: null, opError: null });
      },

      async trashEntry(entry: DirEntry) {
        const root = get().rootPath;
        if (!root) return;
        const open = get().selectedPath;
        const openAffected =
          !!open && (open === entry.path || isUnder(open, entry.path));
        if (openAffected && open) pendingOps.add(open);
        try {
          await deps.files.trash(root, entry.path);
          deps.onFileMutated?.(entry.path);
        } catch (err) {
          set({ opError: err instanceof Error ? err.message : String(err) });
          return;
        } finally {
          if (openAffected && open) pendingOps.delete(open);
        }
        for (const key of [...stash.keys()]) {
          if (key === open) continue;
          if (key === entry.path || isUnder(key, entry.path)) stash.delete(key);
        }
        const tabs = tabsByRoot.get(root) ?? [];
        const nextTabs = tabs.filter((tab) => {
          if (tab.kind !== "file") return true;
          const p = tab.path;
          if (p === open) return true;
          return !(p === entry.path || isUnder(p, entry.path));
        });
        if (nextTabs.length !== tabs.length) {
          tabsByRoot.set(root, nextTabs);
          const modes = { ...(tabModesByRoot.get(root) ?? {}) };
          for (const tab of tabs) {
            if (
              tab.kind === "file" &&
              !nextTabs.some((next) => tabsEqual(next, tab))
            ) {
              delete modes[tab.path];
            }
          }
          tabModesByRoot.set(root, modes);
          set({ tabModes: modes });
          syncTabs();
        }
        if (openAffected && open) {
          await reconcileOpenFile(open);
        }
        set({ opError: null });
        syncDirtyPaths();
        await relist(parentDir(entry.path) ?? entry.path);
      },

      async revealEntry(path: string) {
        const root = get().rootPath;
        if (!root) return;
        try {
          await deps.files.reveal(root, path);
          set({ opError: null });
        } catch (err) {
          set({ opError: err instanceof Error ? err.message : String(err) });
        }
      },

      closeTab(tab: Tab) {
        const root = activeRoot();
        const tabs = root ? (tabsByRoot.get(root) ?? []) : get().openTabs;
        const key = encodeTab(tab);
        const idx = tabs.findIndex((candidate) => encodeTab(candidate) === key);
        if (idx === -1) return;

        const next = tabs.filter((candidate) => encodeTab(candidate) !== key);
        if (root) tabsByRoot.set(root, next);
        else set({ openTabs: next });
        if (tab.kind === "file") removeTabMode(tab.path);
        if (tab.kind === "browser") deps.onBrowserTabClosed?.();
        if (tab.kind === "remote-preview")
          deps.onRemotePreviewClosed?.(tab.host, tab.path);
        if (tab.kind === "remote-files")
          deps.onRemoteFilesClosed?.(tab.host, tab.path);
        const closing = get();
        if (
          tab.kind === "file" &&
          closing.selectedPath === tab.path &&
          (closing.editorStatus === "dirty" ||
            closing.editorStatus === "conflict" ||
            closing.editorStatus === "saving")
        ) {
          stash.set(tab.path, {
            buffer: closing.buffer,
            savedContent: closing.savedContent,
            status: closing.editorStatus === "conflict" ? "conflict" : "dirty",
          });
        }

        if (tabsEqual(get().activeTab, tab)) {
          if (next.length === 0) {
            closeEditor();
            set({ activeTab: null });
          } else {
            const neighbor =
              next[idx - 1] ?? next[idx] ?? next[next.length - 1];
            get().activateTab(neighbor);
          }
        }
        if (root) syncTabs();
        syncDirtyPaths();
      },

      activateTab(tab: Tab) {
        const root = activeRoot();
        const tabs = root ? (tabsByRoot.get(root) ?? []) : get().openTabs;
        if (!tabs.some((candidate) => tabsEqual(candidate, tab))) return;
        suppressOpenIntent = true;
        try {
          if (tab.kind === "file" && root) void get().selectFile(tab.path);
          else set({ activeTab: tab });
        } finally {
          suppressOpenIntent = false;
        }
      },

      openGithubTab() {
        const root = get().rootPath;
        if (!root) return;
        const github: Tab = { kind: "github" };
        const tabs = tabsByRoot.get(root) ?? [];
        if (!tabs.some((tab) => tabsEqual(tab, github))) {
          tabsByRoot.set(root, [...tabs, github]);
          syncTabs();
        }
        set({ activeTab: github, ...openIntent() });
      },

      openReviewTab() {
        const root = get().rootPath;
        if (!root) return;
        const review: Tab = { kind: "review" };
        const tabs = tabsByRoot.get(root) ?? [];
        if (!tabs.some((tab) => tabsEqual(tab, review))) {
          tabsByRoot.set(root, [...tabs, review]);
          syncTabs();
        }
        set({ activeTab: review, ...openIntent() });
      },

      openKodworkTab(taskId: string) {
        const root = get().rootPath;
        if (!root || !taskId) return;
        const kodwork: Tab = { kind: "kodwork", taskId };
        const tabs = tabsByRoot.get(root) ?? [];
        if (!tabs.some((tab) => tabsEqual(tab, kodwork))) {
          tabsByRoot.set(root, [...tabs, kodwork]);
          syncTabs();
        }
        set({ activeTab: kodwork });
      },

      openRemoteFilesTab(host: string, path: string) {
        const root = activeRoot();
        if (!host || !path) return;
        const remote: Tab = { kind: "remote-files", host, path };
        const tabs = root ? (tabsByRoot.get(root) ?? []) : get().openTabs;
        if (!tabs.some((tab) => tabsEqual(tab, remote))) {
          const next = [...tabs, remote];
          if (root) {
            tabsByRoot.set(root, next);
            syncTabs();
          } else {
            set({ openTabs: next });
          }
        }
        set({ activeTab: remote });
      },

      openRemotePreviewTab(host: string, path: string) {
        const root = activeRoot();
        if (!host || !path) return;
        const remote: Tab = { kind: "remote-preview", host, path };
        const tabs = root ? (tabsByRoot.get(root) ?? []) : get().openTabs;
        if (!tabs.some((tab) => tabsEqual(tab, remote))) {
          const next = [...tabs, remote];
          if (root) {
            tabsByRoot.set(root, next);
            syncTabs();
          } else {
            set({ openTabs: next });
          }
        }
        set({ activeTab: remote });
      },

      openBrowserTab() {
        if (!browserEnabled()) return;
        const root = get().rootPath;
        if (!root) return;
        const tabs = tabsByRoot.get(root) ?? [];
        const existing = tabs.find((tab) => tab.kind === "browser");
        const browser: Tab = existing ?? { kind: "browser", url: "" };
        if (!existing) {
          tabsByRoot.set(root, [...tabs, browser]);
          syncTabs();
        }
        set({ activeTab: browser, ...openIntent() });
      },

      setBrowserUrl(url: string) {
        if (!browserEnabled()) return;
        const root = get().rootPath;
        const active = get().activeTab;
        if (!root || active?.kind !== "browser") return;
        const browser: Tab = { kind: "browser", url };
        tabsByRoot.set(
          root,
          (tabsByRoot.get(root) ?? []).map((tab) =>
            tab.kind === "browser" ? browser : tab,
          ),
        );
        set({ activeTab: browser });
        syncTabs();
      },

      cycleTab(direction: 1 | -1) {
        const root = activeRoot();
        const tabs = root ? (tabsByRoot.get(root) ?? []) : get().openTabs;
        if (tabs.length < 2) return;
        const idx = tabs.findIndex((tab) => tabsEqual(tab, get().activeTab));
        const from = idx === -1 ? (direction === 1 ? -1 : 0) : idx;
        const next = (from + direction + tabs.length) % tabs.length;
        get().activateTab(tabs[next]);
      },

      toggleActiveTabMode() {
        const active = get().activeTab;
        const path = active?.kind === "file" ? active.path : null;
        if (!path || !isMarkdownFile(path)) return;
        const current = get().tabModes[path] ?? defaultEditorMode(path);
        setTabMode(path, current === "view" ? "edit" : "view");
      },

      getTabsForRoot(root: string): Tab[] {
        return tabsByRoot.get(root) ?? [];
      },

      dropTabsForRoot(root: string) {
        const had = tabsByRoot.delete(root);
        tabModesByRoot.delete(root);
        activeTabsByRoot.delete(root);
        stashesByRoot.delete(root);
        if (activeRoot() === root) {
          stash = new Map();
          stashesByRoot.set(root, stash);
          closeEditor();
          syncDirtyPaths();
        }
        if (!had) return;
        if (activeRoot() === root)
          set({ openTabs: [], activeTab: null, tabModes: {} });
      },

      async restoreTabs(root: string, paths: string[]) {
        if (activeRoot() !== root) return;
        const gen = rootGen;
        const startTabs = tabsByRoot.get(root) ?? [];
        const seen = new Set<string>();
        const wanted = decodeTabs(paths).filter((tab) => {
          const key = encodeTab(tab);
          if (
            seen.has(key) ||
            (tab.kind === "file" && !isRestorablePathUnderRoot(tab.path, root))
          )
            return false;
          seen.add(key);
          return true;
        });

        const valid: Tab[] = [];
        for (const tab of wanted) {
          if (tab.kind !== "file") {
            valid.push(tab);
            continue;
          }
          try {
            const read = await deps.files.readFile(tab.path);
            if (
              read.kind === "text" ||
              (read.kind === "binary" && viewerKind(tab.path))
            ) {
              valid.push(tab);
            }
          } catch {}
          if (activeRoot() !== root || gen !== rootGen) return;
        }

        if (activeRoot() !== root || gen !== rootGen) return;
        const nowTabs = tabsByRoot.get(root) ?? [];
        if (
          nowTabs.length !== startTabs.length ||
          nowTabs.some((tab, i) => !tabsEqual(tab, startTabs[i]))
        ) {
          return;
        }

        tabsByRoot.set(root, valid);
        syncTabs();
        if (valid.length > 0 && get().activeTab === null) {
          get().activateTab(valid[valid.length - 1]);
        }
      },
    };

    function followRename(from: string, to: string) {
      for (const key of [...stash.keys()]) {
        const next = remapPath(key, from, to);
        if (next && next !== key) {
          const val = stash.get(key)!;
          stash.delete(key);
          stash.set(next, val);
        }
      }
      if (lastSaved) {
        const next = remapPath(lastSaved.path, from, to);
        if (next) lastSaved.path = next;
      }
      for (const save of saves) {
        if (save.root !== activeRoot()) continue;
        const next = remapPath(save.path, from, to);
        if (next) save.path = next;
      }
      const open = get().selectedPath;
      if (open) {
        const next = remapPath(open, from, to);
        if (next && next !== open) set({ selectedPath: next });
      }
      const root = activeRoot();
      if (root) {
        const tabs = tabsByRoot.get(root) ?? [];
        let changed = false;
        const remapped = tabs.map((tab) => {
          if (tab.kind !== "file") return tab;
          const next = remapPath(tab.path, from, to);
          if (next && next !== tab.path) {
            changed = true;
            return { kind: "file", path: next } satisfies Tab;
          }
          return tab;
        });
        if (changed) {
          tabsByRoot.set(root, remapped);
          const modes = tabModesByRoot.get(root) ?? {};
          const remappedModes: Record<string, EditorMode> = {};
          for (const [path, mode] of Object.entries(modes)) {
            remappedModes[remapPath(path, from, to) ?? path] = mode;
          }
          tabModesByRoot.set(root, remappedModes);
          set({ tabModes: remappedModes });
          const active = get().activeTab;
          if (active?.kind === "file") {
            const next = remapPath(active.path, from, to);
            if (next) set({ activeTab: { kind: "file", path: next } });
          }
          syncTabs();
        }
      }
      syncDirtyPaths();
    }
  });
}

function isUnder(path: string, dir: string): boolean {
  return nativeIsDescendant(path, dir);
}

function isRestorablePathUnderRoot(path: string, root: string): boolean {
  return isUnder(normalizeAbsolutePath(path), normalizeAbsolutePath(root));
}

function normalizeAbsolutePath(path: string): string {
  return normalizeNativeAbsolutePath(path);
}

export function remapPath(
  path: string,
  from: string,
  to: string,
): string | null {
  return remapNativePath(path, from, to);
}

function joinPath(parent: string, name: string): string {
  return nativeJoin(parent, name);
}

function validateName(
  state: FilesState,
  edit: FileEdit,
  raw: string,
): string | null {
  const nativeError = validateNativeName(raw, edit.parent);
  if (nativeError) return nativeError;
  const name = raw.trim();
  if (name === "") return "name cannot be empty";
  if (name === "." || name === "..") return "invalid name";
  const targetName = edit.target ? baseName(edit.target) : null;
  const targetPath = joinPath(edit.parent, name);
  if (
    edit.kind === "rename" &&
    edit.target &&
    (name === targetName || nativeEquals(targetPath, edit.target))
  ) {
    return null;
  }
  const siblings = state.children[edit.parent] ?? [];
  if (siblings.some((entry) => nativeEquals(entry.path, targetPath))) {
    return "a file with this name already exists";
  }
  return null;
}

function baseName(path: string): string {
  return nativeBasename(path);
}

export function filterMatches(
  entry: DirEntry,
  needle: string,
  children: Record<string, DirEntry[]>,
): boolean {
  if (needle === "") return true;
  if (entry.name.toLowerCase().includes(needle)) return true;
  if (!entry.isDir) return false;
  const kids = children[entry.path];
  if (!kids) return false;
  return kids.some((k) => filterMatches(k, needle, children));
}

function isKnownDir(state: FilesState, path: string): boolean {
  if (path === state.rootPath) return true;
  if (path in state.children || path in state.expanded) return true;
  for (const entries of Object.values(state.children)) {
    for (const e of entries) {
      if (e.path === path) return e.isDir;
    }
  }
  return false;
}

function parentDir(path: string): string | null {
  return nativeDirname(path);
}
