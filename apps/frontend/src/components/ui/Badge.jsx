export function RoleBadge({ role, className = "" }) {
  return (
    <span
      className={`inline-flex max-w-28 shrink-0 items-center rounded-md border border-line bg-subtle px-2 py-0.5 text-[11px] font-medium break-words text-secondary sm:max-w-44 ${className}`}
    >
      {role}
    </span>
  );
}

const TONES = {
  neutral: "border-line bg-subtle text-secondary",
  accent: "border-hero/25 bg-hero-tint text-hero-text",
  success: "border-emerald-500/20 bg-success-subtle text-success",
  warning: "border-amber-500/20 bg-warning-subtle text-warning",
  danger: "border-red-500/20 bg-danger-subtle text-danger",
};

export default function Badge({ children, tone = "neutral", className = "" }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${TONES[tone] || TONES.neutral} ${className}`}
    >
      {children}
    </span>
  );
}
