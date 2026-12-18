import { Check } from "lucide-react";

export default function Checkbox({
  checked = false,
  disabled = false,
  onChange,
  label,
  description,
  className = "",
  id,
  ...props
}) {
  return (
    <label
      htmlFor={id}
      className={`inline-flex items-start gap-2.5 select-none ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"} ${className}`}
    >
      <span className="relative mt-0.5 flex size-4 shrink-0 items-center justify-center">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={onChange}
          className="peer sr-only"
          {...props}
        />
        <span
          aria-hidden="true"
          className="flex size-4 items-center justify-center rounded border border-control bg-surface transition-colors peer-checked:border-[var(--cta-bg)] peer-checked:bg-[var(--cta-bg)] peer-focus-visible:ring-2 peer-focus-visible:ring-focus"
        >
          {checked && (
            <Check
              className="size-3 text-[var(--cta-text)]"
              strokeWidth={2.5}
            />
          )}
        </span>
      </span>
      {(label || description) && (
        <span className="flex min-w-0 flex-col">
          {label && <span className="text-xs font-medium text-content">{label}</span>}
          {description && (
            <span className="text-xs leading-snug text-muted">{description}</span>
          )}
        </span>
      )}
    </label>
  );
}
