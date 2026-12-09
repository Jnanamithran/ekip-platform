import { useEffect, useState } from "react";
import { getQueryAnalytics } from "../../lib/apiClient";
import Card from "../ui/Card";
import QueryBars from "../results/QueryBars";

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
                <QueryBars data={days.map((day) => ({ label: dayLabel(day.date), value: day.count }))} title="Questions per day" />
            )}
        </Card>
    );
}
