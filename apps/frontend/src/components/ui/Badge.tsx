import type { ReactNode } from "react";

export function RoleBadge({ role }: { role?: string | null }) {
  return (
    <span
      className="inline-flex max-w-24 shrink-0 items-center rounded-md border border-line bg-subtle px-2 py-1 text-xs font-medium break-words text-muted sm:max-w-40"
    >
      {role}
    </span>
  );
}

export default function Badge({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-md border border-line bg-subtle
        px-2 py-1 text-xs font-medium text-muted ${className}`}
    >
      {children}
    </span>
  );
}
