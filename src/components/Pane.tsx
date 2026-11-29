import type { ReactNode } from "react";

type PaneProps = {
  title: string;
  children: ReactNode;
  className?: string;
  headerAction?: ReactNode;
  compactHeader?: boolean;
};

export function Pane({
  title,
  children,
  className = "",
  headerAction,
  compactHeader = false,
}: PaneProps) {
  return (
    <section className={`flex h-full min-w-0 flex-col ${className}`}>
      <header
        className={`flex h-[38px] shrink-0 items-center justify-between gap-2 border-b border-border text-[11px] font-semibold tracking-[0.1em] text-text-dim ${
          compactHeader ? "px-2" : "px-3"
        }`}
      >
        <span>{title}</span>
        {headerAction}
      </header>
      <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
    </section>
  );
}
