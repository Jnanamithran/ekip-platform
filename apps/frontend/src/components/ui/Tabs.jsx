export default function Tabs({ tabs, active, onChange, ariaLabel = "Tabs", className = "" }) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`flex items-center gap-1 overflow-x-auto border-b border-line ${className}`}
    >
      {tabs.map((tab) => {
        const isActive = tab.id === active;
        const Icon = tab.icon;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={`relative inline-flex shrink-0 items-center gap-1.5 px-3 py-2.5 text-[13px] font-medium transition-colors whitespace-nowrap ${
              isActive
                ? "text-content after:absolute after:inset-x-2 after:bottom-0 after:h-[2px] after:rounded-full after:bg-content"
                : "text-muted hover:text-content"
            }`}
          >
            {Icon && <Icon className="size-3.5" strokeWidth={1.75} aria-hidden="true" />}
            <span>{tab.label}</span>
            {tab.count != null && (
              <span className="rounded bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-secondary">
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
