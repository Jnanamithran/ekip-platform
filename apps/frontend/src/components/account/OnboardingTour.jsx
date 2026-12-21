import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../../lib/AuthContext";
import { navForUser } from "../../lib/nav";
import { onboardingStepsForUser } from "../../lib/onboardingTour";
import Button from "../ui/Button";

function getVisibleSteps(user, canAccessAdmin) {
  return onboardingStepsForUser(user, canAccessAdmin).filter((step) => {
    const el = document.querySelector(step.target);
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
}

export default function OnboardingTour() {
  const { bootstrap, user, updatePreferences } = useAuth();
  const preference = bootstrap?.preferences;
  const shouldShow = Boolean(preference && !preference.hasCompletedOnboarding);
  const canAccessAdmin = bootstrap?.capabilities.canAccessAdmin ??
    navForUser(user).some(({ path }) => path === "/app/admin");

  const [visibleSteps, setVisibleSteps] = useState([]);
  const [stepIndex, setStepIndex] = useState(0);
  const [rect, setRect] = useState(null);
  const [busy, setBusy] = useState(false);

  const measure = useCallback(() => {
    if (!shouldShow) return;
    const steps = getVisibleSteps(user, canAccessAdmin);
    setVisibleSteps(steps);
    const active = steps[Math.min(stepIndex, Math.max(0, steps.length - 1))];
    if (!active) {
      setRect(null);
      return;
    }
    const el = document.querySelector(active.target);
    setRect(el ? el.getBoundingClientRect() : null);
  }, [shouldShow, stepIndex, user, canAccessAdmin]);

  useEffect(() => {
    if (!shouldShow) return;
    const timer = setTimeout(measure, 150);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [shouldShow, measure]);

  async function finish() {
    setBusy(true);
    try {
      await updatePreferences({ hasCompletedOnboarding: true });
    } catch {
      // ignore — user can dismiss again
    } finally {
      setBusy(false);
      setStepIndex(0);
    }
  }

  if (!shouldShow || !visibleSteps.length || !rect) return null;

  const safeIndex = Math.min(stepIndex, visibleSteps.length - 1);
  const step = visibleSteps[safeIndex];
  const isLast = safeIndex === visibleSteps.length - 1;
  const pad = 6;
  const cardWidth = 280;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let top = rect.top;
  let left = rect.right + 14;
  let arrowClass = "-left-[6px] top-4 border-b border-l";

  if (step.placement === "bottom" || left + cardWidth > vw - 12) {
    top = rect.bottom + 14;
    left = Math.min(Math.max(12, rect.left + rect.width / 2 - cardWidth / 2), vw - cardWidth - 12);
    arrowClass = "-top-[6px] left-1/2 -translate-x-1/2 border-t border-l";
  } else if (top + 180 > vh - 12) {
    top = Math.max(12, vh - 192);
    arrowClass = "-left-[6px] bottom-5 border-b border-l";
  }

  return (
    <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-label="Welcome tour">
      {/* Highlight cutout ring */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed rounded-lg border-2 border-accent transition-all duration-200"
        style={{
          top: rect.top - pad,
          left: rect.left - pad,
          width: rect.width + pad * 2,
          height: rect.height + pad * 2,
          boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.45)",
        }}
      />

      {/* Floating guide box with arrow */}
      <div
        className="fixed w-[280px] rounded-xl border border-line bg-surface p-4 text-content shadow-xl transition-all duration-200"
        style={{ top, left }}
      >
        <span
          aria-hidden="true"
          className={`absolute size-2.5 rotate-45 border-line bg-surface ${arrowClass}`}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[11px] font-medium text-accent">
            {safeIndex + 1} / {visibleSteps.length}
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={finish}
            className="text-[11px] font-medium text-muted hover:text-content"
          >
            Skip
          </button>
        </div>
        <h3 className="mt-1.5 text-sm font-semibold text-content">{step.title}</h3>
        <p className="mt-1 text-xs leading-relaxed text-secondary">{step.body}</p>
        <div className="mt-3.5 flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={safeIndex === 0 || busy}
            onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
          >
            Back
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={() => (isLast ? finish() : setStepIndex((i) => i + 1))}
          >
            {isLast ? "Done" : "Next"}
          </Button>
        </div>
      </div>
    </div>
  );
}
