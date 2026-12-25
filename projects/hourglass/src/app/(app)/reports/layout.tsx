import { ToolbarPage } from "@/components/layout/page";
import { ReportTabs } from "@/components/reports/report-tabs";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <ToolbarPage>
      <div className="flex min-h-9 items-center gap-3">
        <h1 className="sr-only text-lg font-semibold tracking-tight lg:not-sr-only lg:mr-1">Reports</h1>
        <ReportTabs />
      </div>
      {children}
    </ToolbarPage>
  );
}
