import { useEffect, useRef } from "react";
import { useStore } from "zustand";
import { Annotation, Compartment, EditorState } from "@codemirror/state";
import { EditorView, lineNumbers, keymap } from "@codemirror/view";
import { history, historyKeymap, defaultKeymap } from "@codemirror/commands";
import { syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { filesStore, themeStore } from "../store/appStore";
import { loadLanguage, viewerKind } from "../editor/language";
import { toCodeMirrorTheme } from "../themes/applier";
import { labelFor } from "../shortcuts/bindings";
import { TabStrip } from "./TabStrip";
import { isMarkdownFile } from "../store/files";
import { openMarkdownLink, rawAllowedAnchorHref } from "../markdown/links";
import { renderMarkdown } from "../markdown/render";
import type { FileRead } from "../ipc/contract";
import { GithubPane } from "./GithubPane";
import { BrowserPane } from "./BrowserPane";
import { ReviewPane } from "./ReviewPane";
import { RemoteFilesPane } from "./RemoteFilesPane";
import { RemotePreviewPane } from "./RemotePreviewPane";
import { KodworkPane } from "./kodwork/KodworkPane";
import { nativeBasename } from "../platform/native-path";
import { RELEASE_MANIFEST } from "../release/manifest";

export function EditorPane() {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const themeCompartment = useRef(new Compartment());

  const selectedPath = useStore(filesStore, (s) => s.selectedPath);
  const fileContent = useStore(filesStore, (s) => s.fileContent);
  const loading = useStore(filesStore, (s) => s.loading);
  const buffer = useStore(filesStore, (s) => s.buffer);
  const editorStatus = useStore(filesStore, (s) => s.editorStatus);
  const saveError = useStore(filesStore, (s) => s.saveError);
  const deletedOnDisk = useStore(filesStore, (s) => s.deletedOnDisk);
  const activeTab = useStore(filesStore, (s) => s.activeTab);
  const tabModes = useStore(filesStore, (s) => s.tabModes);

  const isText = fileContent?.kind === "text";
  const viewer = selectedPath ? viewerKind(selectedPath) : null;
  const isMarkdown = selectedPath !== null && isMarkdownFile(selectedPath);
  const editorMode = selectedPath ? (tabModes[selectedPath] ?? "view") : "view";
  const showEditor = isText && !viewer && (!isMarkdown || editorMode === "edit");
  const isDirty = editorStatus === "dirty" || editorStatus === "conflict";

  useEffect(() => {
    if (!isText || !selectedPath || viewer) return;

    let disposed = false;
    void (async () => {
      const lang = await loadLanguage(selectedPath);
      if (disposed || !hostRef.current) return;

      viewRef.current?.destroy();
      const syncUp = EditorView.updateListener.of((u) => {
        if (u.docChanged && !u.transactions.some((t) => t.annotation(fromStore))) {
          filesStore.getState().setBuffer(u.state.doc.toString());
        }
      });
      const saveKey = keymap.of([
        {
          key: "Mod-s",
          preventDefault: true,
          run: () => {
            void filesStore.getState().saveFile();
            return true;
          },
        },
      ]);

      const extensions = [
        lineNumbers(),
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        saveKey,
        syncUp,
        themeCompartment.current.of(toCodeMirrorTheme(themeStore.getState().resolved)),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        EditorView.theme({
          "&": { height: "100%", maxWidth: "100%" },
          ".cm-scroller": { overflow: "auto" },
        }),
        EditorView.lineWrapping,
      ];
      if (lang) extensions.push(lang);

      const view = new EditorView({
        state: EditorState.create({ doc: filesStore.getState().buffer, extensions }),
        parent: hostRef.current,
      });
      viewRef.current = view;

      const ro = new ResizeObserver(() => {
        if (hostRef.current?.offsetParent) view.requestMeasure();
      });
      ro.observe(hostRef.current);
      resizeObserverRef.current = ro;
    })();

    return () => {
      disposed = true;
      resizeObserverRef.current?.disconnect();
      resizeObserverRef.current = null;
      viewRef.current?.destroy();
      viewRef.current = null;
    };
  }, [selectedPath, isText, viewer]);

  useEffect(() => {
    if (!showEditor) return;
    const frame = requestAnimationFrame(() => viewRef.current?.requestMeasure());
    return () => cancelAnimationFrame(frame);
  }, [showEditor]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (view.state.doc.toString() === buffer) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: buffer },
      annotations: fromStore.of(true),
    });
  }, [buffer]);

  useEffect(() => {
    let lastId = themeStore.getState().resolved.id;
    return themeStore.subscribe((s) => {
      if (s.resolved.id === lastId) return;
      lastId = s.resolved.id;
      viewRef.current?.dispatch({
        effects: themeCompartment.current.reconfigure(toCodeMirrorTheme(s.resolved)),
      });
    });
  }, []);

  return (
    <section className="flex h-full min-w-0 flex-col bg-bg">
      <TabStrip />

      <div
        className={`min-h-0 flex-1 flex-col ${activeTab?.kind !== "file" && activeTab !== null ? "hidden" : "flex"}`}
      >
        {isText && (isDirty || editorStatus === "saving") && (
          <div className="flex items-center gap-2 border-b border-border bg-surface px-4 py-1 text-xs text-text-dim">
            {isDirty && (
              <span className="shrink-0">{labelFor("save-file")} to save</span>
            )}
            {editorStatus === "saving" && <span className="text-text-dim">saving…</span>}
          </div>
        )}

        {editorStatus === "conflict" && (
          <div className="flex items-center gap-3 border-b border-[color-mix(in_srgb,var(--kd-warning)_45%,transparent)] bg-[color-mix(in_srgb,var(--kd-warning)_10%,transparent)] px-4 py-2 text-xs text-[var(--kd-warning)]">
            <span className="flex-1">
              {deletedOnDisk
                ? "This file was deleted on disk while you had unsaved edits."
                : "This file changed on disk while you had unsaved edits."}
            </span>
            <button
              type="button"
              className="rounded border border-[color-mix(in_srgb,var(--kd-warning)_55%,transparent)] px-2 py-1 hover:bg-[color-mix(in_srgb,var(--kd-warning)_16%,transparent)]"
              onClick={() => filesStore.getState().reloadFromDisk()}
            >
              {deletedOnDisk ? "Close file" : "Reload from disk"}
            </button>
            <button
              type="button"
              className="rounded border border-[color-mix(in_srgb,var(--kd-warning)_55%,transparent)] px-2 py-1 hover:bg-[color-mix(in_srgb,var(--kd-warning)_16%,transparent)]"
              onClick={() => filesStore.getState().keepMine()}
            >
              {deletedOnDisk ? "Keep my version (re-create)" : "Keep my version"}
            </button>
          </div>
        )}

        {saveError && (
          <div className="border-b border-[color-mix(in_srgb,var(--kd-error)_45%,transparent)] bg-[color-mix(in_srgb,var(--kd-error)_10%,transparent)] px-4 py-2 text-xs text-[var(--kd-error)]">
            Could not save: {saveError}
          </div>
        )}

        <div className="relative min-h-0 flex-1">
          {isText && (
            <div
              ref={hostRef}
              className={`absolute inset-0 overflow-hidden ${showEditor ? "" : "hidden"}`}
            />
          )}
          {isText && isMarkdown && editorMode === "view" && (
            <MarkdownView markdown={buffer} />
          )}
          {selectedPath && viewer === "image" && fileContent && fileContent.kind !== "tooLarge" && (
            <ImageViewer path={selectedPath} bytes={viewerBytes(fileContent)} />
          )}
          {selectedPath && viewer === "pdf" && fileContent && fileContent.kind !== "tooLarge" && (
            <PdfViewer path={selectedPath} bytes={viewerBytes(fileContent)} />
          )}
          {!selectedPath && <Placeholder text="Select a file to view it here" />}
          {loading && selectedPath && <Placeholder text="Loading…" />}
          {fileContent?.kind === "tooLarge" && (
            <Placeholder
              text={`File too large to preview (${formatBytes(fileContent.bytes)})`}
            />
          )}
          {fileContent?.kind === "binary" && !viewer && <Placeholder text="Binary file — no preview" />}
        </div>
      </div>
      {activeTab?.kind === "github" && (
        <div className="relative min-h-0 flex-1">
          <GithubPane />
        </div>
      )}
      {RELEASE_MANIFEST.features.browser && activeTab?.kind === "browser" && (
        <div className="relative min-h-0 flex-1">
          <BrowserPane url={activeTab.url} />
        </div>
      )}
      {activeTab?.kind === "review" && (
        <div className="relative min-h-0 flex-1">
          <ReviewPane />
        </div>
      )}
      {activeTab?.kind === "remote-files" && (
        <div className="relative min-h-0 flex-1">
          <RemoteFilesPane host={activeTab.host} path={activeTab.path} />
        </div>
      )}
      {activeTab?.kind === "remote-preview" && (
        <div className="relative min-h-0 flex-1">
          <RemotePreviewPane host={activeTab.host} path={activeTab.path} />
        </div>
      )}
      {activeTab?.kind === "kodwork" && (
        <div className="relative min-h-0 flex-1">
          <KodworkPane taskId={activeTab.taskId} />
        </div>
      )}
    </section>
  );
}

function MarkdownView({ markdown }: { markdown: string }) {
  const html = renderMarkdown(markdown);

  return (
    <div className="absolute inset-0 overflow-auto">
      <article
        className="markdown-view"
        onClick={(event) => {
          const target = event.target;
          if (!(target instanceof Element)) return;
          const link = target.closest<HTMLAnchorElement>("a");
          if (!link) return;
          event.preventDefault();
          const href = rawAllowedAnchorHref(link);
          if (href) void openMarkdownLink(href);
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}

function ImageViewer({ path, bytes }: { path: string; bytes: number }) {
  return (
    <figure className="document-image-stage absolute inset-0 flex min-h-0 flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <img src={documentUrl(path)} alt={fileName(path)} className="max-h-full max-w-full object-contain" />
      </div>
      <DocumentMeta path={path} bytes={bytes} />
    </figure>
  );
}

function PdfViewer({ path, bytes }: { path: string; bytes: number }) {
  return (
    <div className="absolute inset-0 flex min-h-0 flex-col overflow-hidden bg-surface">
      <div className="min-h-0 flex-1">
        <embed src={documentUrl(path)} type="application/pdf" title={fileName(path)} className="block h-full w-full" />
      </div>
      <DocumentMeta path={path} bytes={bytes} />
    </div>
  );
}

function DocumentMeta({ path, bytes }: { path: string; bytes: number }) {
  return (
    <div className="shrink-0 border-t border-border bg-surface px-3 py-1.5 text-xs text-text-dim">
      {fileName(path)} <span aria-hidden="true">·</span> {formatBytes(bytes)}
    </div>
  );
}

function documentUrl(path: string): string {
  return `kodade-doc://localhost/?path=${encodeURIComponent(path)}`;
}

function viewerBytes(fileContent: FileRead | null): number {
  if (!fileContent) return 0;
  if (fileContent.kind === "binary" || fileContent.kind === "tooLarge") {
    return fileContent.bytes ?? 0;
  }
  return new TextEncoder().encode(fileContent.content).length;
}

function fileName(path: string): string {
  return nativeBasename(path);
}

const fromStore = Annotation.define<boolean>();

function Placeholder({ text }: { text: string }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center">
      <p className="text-sm text-text-dim">{text}</p>
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (bytes >= 1_048_576) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}
