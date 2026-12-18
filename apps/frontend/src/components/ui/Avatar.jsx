const SIZES = {
  sm: "size-7 text-[11px]",
  md: "size-8 text-xs",
};

export default function Avatar({ name, size = "md" }) {
  const initials = (name || "?")
    .trim()
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-md border border-line bg-subtle font-mono font-medium text-content ${SIZES[size] || SIZES.md}`}
      aria-hidden="true"
    >
      {initials || "?"}
    </div>
  );
}
