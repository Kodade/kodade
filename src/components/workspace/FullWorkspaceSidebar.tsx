import { useState, type ReactNode } from "react";
import { WorkspaceHeader, type WorkspaceActions } from "./WorkspaceHeader";

export type FullWorkspaceSidebarProps = {
  actions: WorkspaceActions;
  lead?: ReactNode;
  supplemental?: ReactNode;
  footer?: ReactNode;
  launcher?: ReactNode;
};

export function FullWorkspaceSidebar({
  actions,
  lead,
  supplemental,
  footer,
  launcher,
}: FullWorkspaceSidebarProps) {
  const [query, setQuery] = useState("");

  return (
    <nav
      className="flex h-full min-w-0 flex-col p-2"
      aria-label="Köd workspace"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        setQuery("");
      }}
    >
      <WorkspaceHeader
        query={query}
        onQueryChange={setQuery}
        actions={actions}
        launcher={launcher}
      />
      <div data-workspace-scroll className="min-h-0 flex-1 overflow-y-auto">
        {lead}
        {supplemental}
      </div>
      {footer}
    </nav>
  );
}
