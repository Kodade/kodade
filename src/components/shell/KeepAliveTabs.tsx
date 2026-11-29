import { useState, type ReactNode } from "react";

export interface KeepAliveTab {
  id: string;
  render: (active: boolean) => ReactNode;
}

export function KeepAliveTabs({
  tabs,
  activeId,
  className = "",
  panelId,
  labelledBy,
}: {
  tabs: KeepAliveTab[];
  activeId: string;
  className?: string;
  panelId?: (id: string) => string;
  labelledBy?: (id: string) => string;
}) {
  const [seenIds, setSeenIds] = useState<string[]>(() =>
    activeId ? [activeId] : [],
  );

  const tabIds = tabs.map((tab) => tab.id);
  const activeKnown = tabIds.includes(activeId);
  const needsAdd = activeKnown && !seenIds.includes(activeId);
  const needsPrune = seenIds.some((id) => !tabIds.includes(id));
  if (needsAdd || needsPrune) {
    setSeenIds((prev) => {
      const kept = prev.filter((id) => tabIds.includes(id));
      return activeKnown && !kept.includes(activeId)
        ? [...kept, activeId]
        : kept;
    });
  }

  const mounted = seenIds
    .map((id) => tabs.find((tab) => tab.id === id))
    .filter((tab): tab is KeepAliveTab => Boolean(tab));

  return (
    <div className={`flex h-full min-h-0 flex-col ${className}`}>
      {mounted.map((tab) => {
        const active = tab.id === activeId;
        return (
          <div
            key={tab.id}
            role="tabpanel"
            id={panelId?.(tab.id)}
            aria-labelledby={labelledBy?.(tab.id)}
            data-tab-id={tab.id}
            data-tab-active={String(active)}
            className="min-h-0 flex-1"
            style={active ? undefined : { display: "none" }}
          >
            {tab.render(active)}
          </div>
        );
      })}
    </div>
  );
}
