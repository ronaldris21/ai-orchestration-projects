import { PageContainer } from "@/components/layout/page";
import { ReportTabs } from "@/components/reports/report-tabs";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <PageContainer className="gap-3">
      {/* Title and report types share a row, so the data starts high. */}
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-4">
        <h1 className="text-2xl font-semibold tracking-tight">Reports</h1>
        <ReportTabs />
      </div>
      {children}
    </PageContainer>
  );
}
