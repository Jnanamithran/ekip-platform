export default function Switch({
  checked = false,
  disabled = false,
  onChange,
  label,
  icon: Icon,
  className = "",
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange?.(!checked)}
      className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50 ${
        checked
          ? "border-hero/30 bg-hero-tint text-hero-text"
          : "border-line bg-transparent text-secondary hover:border-control hover:text-content"
      } ${className}`}
    >
      {Icon && <Icon className="size-3.5" strokeWidth={1.75} aria-hidden="true" />}
      {label && <span>{label}</span>}
      <span
        aria-hidden="true"
        className={`relative h-3.5 w-6 rounded-full transition-colors ${
          checked ? "bg-[var(--cta-bg)]" : "bg-control"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 size-2.5 rounded-full transition-transform ${
            checked
              ? "translate-x-2.5 bg-[var(--cta-text)]"
              : "translate-x-0 bg-secondary"
          }`}
        />
      </span>
    </button>
  );
}
