const VARIANTS = {
  primary:
    "bg-[var(--cta-bg)] text-[var(--cta-text)] font-medium shadow-[0_1px_2px_rgb(0_0_0/10%)] enabled:hover:bg-[var(--cta-hover)] enabled:active:scale-[0.985]",
  secondary:
    "border border-line bg-surface text-content font-medium shadow-[0_1px_2px_rgb(0_0_0/4%)] enabled:hover:border-control enabled:hover:bg-subtle enabled:active:scale-[0.985]",
  ghost:
    "bg-transparent text-secondary font-medium enabled:hover:bg-subtle enabled:hover:text-content enabled:active:scale-[0.985]",
  danger:
    "border border-danger/25 bg-danger/10 text-danger font-medium enabled:hover:bg-danger/20 enabled:active:scale-[0.985]",
};

const SIZES = {
  sm: "min-h-8 px-2.5 py-1 text-xs rounded-lg",
  md: "min-h-9 px-3.5 py-1.5 text-[13px] rounded-lg",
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
      className={`inline-flex items-center justify-center gap-1.5 transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-45 ${VARIANTS[variant] || VARIANTS.primary} ${SIZES[size] || SIZES.md} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
