const SIZES = {
  sm: "size-7 text-[11px]",
  md: "size-8 text-xs",
};

const TINTS = [
  "border-line bg-subtle text-content",
  "border-accent/25 bg-accent-subtle text-hero-text",
  "border-success/25 bg-success-subtle text-success",
  "border-warning/25 bg-warning-subtle text-warning",
];

function tintFor(seed) {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return TINTS[Math.abs(hash) % TINTS.length];
}

export default function Avatar({ name, size = "md" }) {
  const safeName = (name || "?").trim();
  const initials = safeName
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-md border font-mono font-medium ${tintFor(safeName)} ${SIZES[size] || SIZES.md}`}
      aria-hidden="true"
    >
      {initials || "?"}
    </div>
  );
}
