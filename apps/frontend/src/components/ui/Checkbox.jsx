import { Check, Minus } from "lucide-react";

export default function Checkbox({
  checked = false,
  indeterminate = false,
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
      className={`group inline-flex items-start gap-2.5 select-none ${disabled ? "cursor-not-allowed opacity-45" : "cursor-pointer"} ${className}`}
    >
      <span className="relative mt-[1px] flex size-4 shrink-0 items-center justify-center">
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
          className={`flex size-4 items-center justify-center rounded-[5px] border-[1.5px] shadow-[0_1px_2px_rgb(0_0_0/5%)] transition-all duration-150 ease-out peer-focus-visible:ring-2 peer-focus-visible:ring-focus peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background ${
            checked || indeterminate
              ? "border-[var(--accent)] bg-[var(--accent)] shadow-[0_1px_2px_rgb(0_0_0/12%)]"
              : "border-control bg-surface group-hover:border-content group-hover:bg-subtle"
          } ${!disabled ? "group-active:scale-[0.92]" : ""}`}
        >
          {indeterminate ? (
            <Minus
              className="size-3 text-[var(--accent-foreground)] transition-all duration-150"
              strokeWidth={3}
            />
          ) : (
            <Check
              className={`size-3 text-[var(--accent-foreground)] transition-all duration-150 ease-out ${
                checked ? "scale-100 opacity-100" : "scale-50 opacity-0"
              }`}
              strokeWidth={3}
            />
          )}
        </span>
      </span>
      {(label || description) && (
        <span className="flex min-w-0 flex-col">
          {label && (
            <span className="text-[13px] leading-[18px] font-medium text-content">
              {label}
            </span>
          )}
          {description && (
            <span className="text-xs leading-snug text-muted">{description}</span>
          )}
        </span>
      )}
    </label>
  );
}
