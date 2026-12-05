import type { ComponentPropsWithRef } from "react";

const VARIANTS = {
  primary: "bg-accent text-on-accent enabled:hover:bg-accent-hover",
  secondary: "border border-control bg-surface text-content enabled:hover:bg-subtle",
  ghost: "bg-transparent text-muted enabled:hover:bg-subtle enabled:hover:text-content",
  danger: "bg-danger text-on-danger enabled:hover:opacity-90",
};

/**
 * Base button. Keep call sites honest: the label should say
 * exactly what happens ("Upload document", not "Submit").
 */
export default function Button({
  variant = "primary",
  className = "",
  children,
  ...props
}: ComponentPropsWithRef<"button"> & { variant?: keyof typeof VARIANTS }) {
  return (
    <button
      className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-md px-4 py-2
        text-center text-sm font-medium transition-colors duration-150 disabled:opacity-50
        disabled:cursor-not-allowed ${VARIANTS[variant]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
