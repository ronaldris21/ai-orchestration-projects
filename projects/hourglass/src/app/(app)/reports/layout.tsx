import { PageContainer } from "@/components/layout/page";
import { ReportTabs } from "@/components/reports/report-tabs";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <PageContainer className="gap-4">
      {/* The title and the report switch share one row, so the report starts higher. */}
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Reports</h1>
        <ReportTabs />
      </div>
      {children}
    </PageContainer>
  );
}
