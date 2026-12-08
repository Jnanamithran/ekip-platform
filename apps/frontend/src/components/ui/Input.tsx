import type { ComponentPropsWithRef, ReactNode } from "react";

export default function Input({
  label, error, id, className = "", ...props
}: ComponentPropsWithRef<"input"> & { label?: ReactNode; error?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {label && (
        <label htmlFor={id} className="text-sm font-medium text-content">
          {label}
        </label>
      )}
      <input
        id={id}
        className={`form-control w-full
          ${error ? "border-danger" : ""} ${className}`}
        aria-invalid={!!error}
        {...props}
      />
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}
