import { ChevronDown } from "lucide-react";

export default function Select({
  label,
  hint,
  error,
  id,
  className = "",
  wrapperClassName = "",
  children,
  ...props
}) {
  const selectEl = (
    <div className={`relative min-w-0 ${wrapperClassName}`}>
      <select
        id={id}
        className={`select-control w-full ${error ? "border-red-500/50" : ""} ${className}`}
        aria-invalid={!!error}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-muted"
        strokeWidth={1.75}
        aria-hidden="true"
      />
    </div>
  );

  if (!label && !hint && !error) return selectEl;

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {label && (
        <label htmlFor={id} className="text-xs font-medium text-secondary">
          {label}
        </label>
      )}
      {selectEl}
      {hint && !error && <span className="text-xs text-muted">{hint}</span>}
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}
