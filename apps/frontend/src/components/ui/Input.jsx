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
        <label htmlFor={id} className="text-[12px] font-medium tracking-[-0.005em] text-secondary">
          {label}
        </label>
      )}
      <input
        id={id}
        className={`form-control w-full shadow-[0_1px_2px_rgb(0_0_0/3%)] ${error ? "border-danger/50 focus:border-danger" : ""} ${className}`}
        aria-invalid={!!error}
        {...props}
      />
      {hint && !error && <span className="text-[11px] leading-snug text-muted">{hint}</span>}
      {error && <span className="text-[11px] leading-snug text-danger">{error}</span>}
    </div>
  );
}
