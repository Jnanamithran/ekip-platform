import PageTransition from "../components/motion/PageTransition";
import Card from "../components/ui/Card";
import QueryActivityChart from "../components/dashboard/QueryActivityChart";

export default function Analytics() {
  return (
    <PageTransition className="page-stack max-w-5xl">
      <div className="page-heading">
        <h1 className="text-2xl font-semibold tracking-tight text-content">Analytics</h1>
        <p className="text-sm text-muted">Organization search activity over the last seven days.</p>
      </div>
      <Card className="p-5">
        <QueryActivityChart />
      </Card>
    </PageTransition>
  );
}
