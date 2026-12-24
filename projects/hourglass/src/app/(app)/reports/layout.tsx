import { PageContainer, PageHeader } from "@/components/layout/page";
import { ReportTabs } from "@/components/reports/report-tabs";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <PageContainer className="gap-4">
      {/* The report types sit beside the title, so the data starts higher. */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
        <PageHeader title="Reports" />
        <ReportTabs />
      </div>
      {children}
    </PageContainer>
  );
}
