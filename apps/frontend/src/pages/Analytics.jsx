import PageTransition from "../components/motion/PageTransition";
import UsageAnalytics from "../components/dashboard/UsageAnalytics";
import QueryActivityChart from "../components/dashboard/QueryActivityChart";

export default function Analytics({ embedded = false }) {
  const content = (
    <div className="page-stack max-w-5xl">
      {!embedded && (
        <header className="page-heading border-b border-line pb-4">
          <h1 className="text-2xl font-semibold tracking-tight text-content">Analytics</h1>
          <p className="text-sm text-secondary">
            Organization search activity over the last seven days.
          </p>
        </header>
      )}
      <QueryActivityChart />
      <UsageAnalytics />
    </div>
  );

  return embedded ? content : <PageTransition>{content}</PageTransition>;
}
