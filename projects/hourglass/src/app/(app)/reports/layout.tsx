import { BAR_FRAME, PageBar, PageContainer } from "@/components/layout/page";
import { ReportTabs } from "@/components/reports/report-tabs";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <PageContainer className={BAR_FRAME}>
      <PageBar title="Reports">
        <ReportTabs />
      </PageBar>
      {children}
    </PageContainer>
  );
}
