import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "../../lib/AuthContext";
import {
  adminNavigationForUser,
  adminNavigationGroupsForUser,
  adminTabsForUser,
  isAdminArea,
  navForUser,
} from "../../lib/nav";
import {
  adminPageGuideFor,
  adminPageIdFor,
  adminPageSpotlightSteps,
} from "../../lib/adminPageGuides";
import Button from "../ui/Button";
import StatusBanner from "../ui/StatusBanner";

const EMPTY_TOUR_STATE = Object.freeze({});

function getVisibleSteps(steps) {
  return steps.map((step) => {
    let element = document.querySelector(step.target);
    if (element && Number.isInteger(step.sectionIndex)) {
      const headings = [...element.querySelectorAll("h2, h3, h4")].filter((heading) => {
        const rect = heading.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
      const heading = headings[step.sectionIndex];
      if (heading) element = heading.closest("section, article") || heading;
    }
    if (!element) return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 ? { ...step, element } : false;
  }).filter(Boolean);
}

function currentAdminPage(user, location) {
  const entries = adminNavigationForUser(user);
  const currentPath = location.pathname + location.search;
  const exact = entries.find((entry) => entry.path === currentPath);
  if (exact) return { ...exact, id: adminPageIdFor(exact, location.pathname) };

  const tabId = new URLSearchParams(location.search).get("tab");
  if (tabId) {
    const tab = adminTabsForUser(user).find((entry) => entry.id === tabId);
    if (tab) return tab;
  }

  const routeTab = adminTabsForUser(user).find((entry) => entry.path.split("?")[0] === location.pathname);
  if (routeTab) return routeTab;
  const fallback = entries.find((entry) => entry.path.split("?")[0] === location.pathname);
  return fallback ? { ...fallback, id: adminPageIdFor(fallback, location.pathname) } : null;
}

export default function AdminPageGuide() {
  const { bootstrap, user, updatePreferences } = useAuth();
  const location = useLocation();
  const [manualTour, setManualTour] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canAccessAdmin = bootstrap?.capabilities?.canAccessAdmin ??
    navForUser(user).some(({ path }) => path === "/app/admin");
  const inAdminArea = Boolean(canAccessAdmin && isAdminArea(location.pathname));
  const page = useMemo(() => currentAdminPage(user, location), [user, location]);
  const preferences = bootstrap?.preferences;
  const tourState = preferences?.adminTourState || EMPTY_TOUR_STATE;
  const canShowGuide = Boolean(inAdminArea && preferences?.hasCompletedOnboarding && page);
  const autoTour = !canShowGuide ? null
    : !tourState.welcome ? { kind: "welcome" }
      : !tourState[page.id] ? { kind: "page", page }
        : null;
  const tour = canShowGuide ? manualTour || autoTour : null;
  const tourKey = tour ? `${tour.kind}:${tour.page?.id || "welcome"}` : "";
  const isPageTour = tour?.kind === "page";
  const pageGuide = useMemo(
    () => isPageTour ? adminPageGuideFor(page) : null,
    [isPageTour, page],
  );
  const steps = useMemo(() => {
    if (!tourKey) return [];
    if (isPageTour) return adminPageSpotlightSteps(page, pageGuide);
    const availableGroups = adminNavigationGroupsForUser(user)
      .map((group) => `${group.title}: ${group.items.map(({ label }) => label).join(", ")}`)
      .join(". ");
    return [
      {
        target: '[data-admin-guide="heading"], main h1',
        title: "Welcome to the Admin Panel",
        body: "Your navigation only includes workspace tools your account is allowed to use.",
      },
      {
        target: '[data-admin-guide="content"]',
        title: "Your available sections",
        body: availableGroups || "Use the Admin Panel navigation to open the tools available to you.",
      },
    ];
  }, [isPageTour, page, pageGuide, tourKey, user]);
  const [stepProgress, setStepProgress] = useState({ key: "", index: 0 });
  const stepIndex = stepProgress.key === tourKey ? stepProgress.index : 0;
  const updateStepIndex = (update) => {
    const index = typeof update === "function" ? update(stepIndex) : update;
    setStepProgress({ key: tourKey, index });
  };
  const [visibleSteps, setVisibleSteps] = useState([]);
  const [rect, setRect] = useState(null);

  const measure = useCallback(() => {
    if (!canShowGuide || !tourKey) {
      setVisibleSteps([]);
      setRect(null);
      return;
    }
    const available = getVisibleSteps(steps);
    setVisibleSteps(available);
    const active = available[Math.min(stepIndex, Math.max(0, available.length - 1))];
    setRect(active ? active.element.getBoundingClientRect() : null);
  }, [canShowGuide, stepIndex, steps, tourKey]);

  useEffect(() => {
    if (!tourKey) return undefined;
    const timer = setTimeout(measure, 150);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [measure, tourKey]);

  useEffect(() => {
    function replay() {
      if (canShowGuide) {
        setStepProgress({ key: `page:${page.id}`, index: 0 });
        setManualTour({ kind: "page", page });
      }
    }
    window.addEventListener("ekip:admin-guide", replay);
    return () => window.removeEventListener("ekip:admin-guide", replay);
  }, [canShowGuide, page]);

  async function finish() {
    if (!tour || busy) return;
    const tourId = tour.kind === "welcome" ? "welcome" : tour.page.id;
    setBusy(true);
    setError("");
    try {
      await updatePreferences({ adminTourState: { [tourId]: true } });
      setManualTour(null);
      setStepProgress({ key: tourKey, index: 0 });
    } catch (failure) {
      setError(failure.message || "Could not save your guide progress.");
    } finally {
      setBusy(false);
    }
  }

  if (!canShowGuide || !tour || !visibleSteps.length || !rect) return null;

  const safeIndex = Math.min(stepIndex, visibleSteps.length - 1);
  const step = visibleSteps[safeIndex];
  const isLast = safeIndex === visibleSteps.length - 1;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const cardWidth = Math.min(280, viewportWidth - 24);
  const cardHeight = 260;
  let top = rect.top;
  let left = rect.right + 14;
  let arrowClass = "-left-[6px] top-4 border-b border-l";

  if (left + cardWidth > viewportWidth - 12) {
    top = rect.bottom + 14;
    left = Math.min(
      Math.max(12, rect.left + rect.width / 2 - cardWidth / 2),
      viewportWidth - cardWidth - 12,
    );
    arrowClass = "-top-[6px] left-1/2 -translate-x-1/2 border-t border-l";
  }
  if (top + cardHeight > viewportHeight - 12) {
    top = Math.max(12, viewportHeight - cardHeight - 12);
    arrowClass = "-left-[6px] bottom-5 border-b border-l";
  }

  return (
    <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-label="Admin panel guide">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed rounded-lg border-2 border-accent transition-all duration-200"
        style={{
          top: rect.top - 6,
          left: rect.left - 6,
          width: rect.width + 12,
          height: rect.height + 12,
          boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.45)",
        }}
      />
      <div
        className="fixed max-h-[calc(100dvh-24px)] w-[calc(100vw-24px)] max-w-[280px] overflow-y-auto rounded-xl border border-line bg-surface p-4 text-content shadow-xl transition-all duration-200"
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
          <button type="button" disabled={busy} onClick={finish}
            className="text-[11px] font-medium text-muted hover:text-content">
            Skip
          </button>
        </div>
        <h3 className="mt-1.5 text-sm font-semibold text-content">{step.title}</h3>
        <p className="mt-1 text-xs leading-relaxed text-secondary">{step.body}</p>
        {error && <StatusBanner tone="error" message={error} className="mt-2" />}
        <div className="mt-3.5 flex items-center justify-between gap-2">
          <Button type="button" variant="ghost" size="sm" disabled={safeIndex === 0 || busy}
            onClick={() => updateStepIndex((index) => Math.max(0, index - 1))}>
            Back
          </Button>
          {tour.kind === "page" && (
            <Button type="button" variant="ghost" size="sm" disabled={busy}
              onClick={() => { setStepProgress({ key: "welcome:welcome", index: 0 }); setManualTour({ kind: "welcome" }); }}>
              Admin overview
            </Button>
          )}
          <Button type="button" size="sm" disabled={busy}
            onClick={() => (isLast ? finish() : updateStepIndex((index) => index + 1))}>
            {busy ? "Saving…" : isLast ? "Done" : "Next"}
          </Button>
        </div>
      </div>
    </div>
  );
}
