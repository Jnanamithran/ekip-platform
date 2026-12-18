const VARIANTS = {
  primary:
    "bg-[var(--cta-bg)] text-[var(--cta-text)] font-semibold enabled:hover:bg-[var(--cta-hover)]",
  secondary:
    "border border-line bg-surface text-content font-medium enabled:hover:border-control enabled:hover:bg-subtle",
  ghost:
    "bg-transparent text-secondary font-medium enabled:hover:bg-subtle enabled:hover:text-content",
  danger:
    "border border-red-500/25 bg-red-500/10 text-danger font-medium enabled:hover:bg-red-500/20",
};

const SIZES = {
  sm: "min-h-8 px-2.5 py-1 text-xs rounded-md",
  md: "min-h-9 px-3.5 py-1.5 text-sm rounded-lg",
  icon: "size-8 p-0 rounded-lg",
};

export default function Button({
  variant = "primary",
  size = "md",
  className = "",
  children,
  ...props
}) {
  return (
    <button
      className={`inline-flex items-center justify-center gap-1.5 transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45 ${VARIANTS[variant] || VARIANTS.primary} ${SIZES[size] || SIZES.md} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
