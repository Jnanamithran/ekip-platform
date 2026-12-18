export default function Input({
  label,
  error,
  hint,
  id,
  className = "",
  ...props
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {label && (
        <label htmlFor={id} className="text-xs font-medium text-secondary">
          {label}
        </label>
      )}
      <input
        id={id}
        className={`form-control w-full ${error ? "border-red-500/50 focus:border-red-500" : ""} ${className}`}
        aria-invalid={!!error}
        {...props}
      />
      {hint && !error && <span className="text-xs text-muted">{hint}</span>}
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}
