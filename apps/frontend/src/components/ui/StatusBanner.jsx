import { AlertCircle, AlertTriangle, CheckCircle2, Info, RotateCw, X } from "lucide-react";

const TONES = {
  error: {
    box: "border-red-500/20 bg-red-500/10 text-content",
    icon: "text-danger",
    Icon: AlertCircle,
    role: "alert",
  },
  warning: {
    box: "border-amber-500/25 bg-amber-500/10 text-content",
    icon: "text-warning",
    Icon: AlertTriangle,
    role: "status",
  },
  success: {
    box: "border-emerald-500/20 bg-emerald-500/10 text-content",
    icon: "text-success",
    Icon: CheckCircle2,
    role: "status",
  },
  info: {
    box: "border-line bg-surface text-secondary",
    icon: "text-accent",
    Icon: Info,
    role: "status",
  },
};

export default function StatusBanner({
  tone = "error",
  title,
  message,
  children,
  onRetry,
  retryLabel = "Retry",
  onDismiss,
  className = "",
}) {
  const config = TONES[tone] || TONES.error;
  const { Icon } = config;

  return (
    <div
      role={config.role}
      className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm ${config.box} ${className}`}
    >
      <Icon
        className={`mt-0.5 size-4 shrink-0 ${config.icon}`}
        strokeWidth={1.75}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1 break-words">
        {title && <p className="font-medium text-content">{title}</p>}
        {message && <p className={title ? "mt-0.5 text-xs text-secondary" : ""}>{message}</p>}
        {children}
      </div>
      {(onRetry || onDismiss) && (
        <div className="flex shrink-0 items-center gap-1.5">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-xs font-medium text-content transition-colors hover:border-control hover:bg-subtle"
            >
              <RotateCw className="size-3" strokeWidth={1.75} aria-hidden="true" />
              {retryLabel}
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss message"
              className="inline-flex size-6 items-center justify-center rounded-md text-muted transition-colors hover:bg-subtle hover:text-content"
            >
              <X className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
