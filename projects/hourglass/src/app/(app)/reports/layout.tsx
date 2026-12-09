import { PageContainer, PageHeader } from "@/components/layout/page";
import { ReportTabs } from "@/components/reports/report-tabs";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <PageContainer>
      <PageHeader title="Reports" />
      <ReportTabs />
      {children}
    </PageContainer>
  );
}
