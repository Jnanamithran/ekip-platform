import { useEffect, useState } from "react";
import { getQueryAnalytics } from "../../lib/apiClient";
import Card from "../ui/Card";

interface QueryDay {
  date: string;
  count: number;
}

function dayLabel(isoDate: string) {
    return new Date(isoDate + "T00:00:00Z").toLocaleDateString(undefined, {
        weekday: "short",
        timeZone: "UTC",
    });
}

export default function QueryActivityChart() {
    const [days, setDays] = useState<QueryDay[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    useEffect(() => {
        let active = true;
        getQueryAnalytics()
            .then((res) => {
                if (active) setDays(res.data ?? []);
            })
            .catch((err) => {
                if (active) setError(err.message);
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, []);

    const total = days.reduce((sum, d) => sum + d.count, 0);
    const max = Math.max(1, ...days.map((d) => d.count));

    return (
        <Card className="p-4 sm:p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                    <h2 className="text-base font-semibold text-content">Questions asked</h2>
                    <p className="mt-1 text-sm text-muted">
                        Last 7 days (UTC), across your organization
                    </p>
                </div>
                {!loading && !error && (
                    <p className="font-mono text-xs tabular-nums text-muted">{total} total</p>
                )}
            </div>

            {loading ? (
                <p role="status" className="mt-4 text-sm text-muted">Loading activity...</p>
            ) : error ? (
                <p role="alert" className="mt-4 text-sm text-danger">
                    Failed to load activity: {error}
                </p>
            ) : total === 0 ? (
                <p className="mt-4 text-sm text-muted">No questions asked in the last 7 days.</p>
            ) : (
                <div
                    className="mt-6 flex h-44 items-end gap-2 border-b border-line pb-2 sm:gap-4"
                    role="img"
                    aria-label={`Questions per day: ${days
                        .map((d) => `${dayLabel(d.date)} ${d.count}`)
                        .join(", ")}`}
                >
                    {days.map((d) => (
                        <div key={d.date} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                            <span className="font-mono text-xs tabular-nums text-muted">{d.count}</span>
                            <div
                                className="w-full max-w-12 rounded-t-md bg-accent"
                                style={{
                                    height: `${(d.count / max) * 100}%`,
                                    minHeight: d.count > 0 ? "4px" : "2px",
                                    opacity: d.count > 0 ? 1 : 0.25,
                                }}
                            />
                            <span className="text-xs text-muted">{dayLabel(d.date)}</span>
                        </div>
                    ))}
                </div>
            )}
        </Card>
    );
}
