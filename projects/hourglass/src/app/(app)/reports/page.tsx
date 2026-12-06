import type { Metadata } from "next";
import { PlaceholderPage } from "@/components/shell/placeholder-page";

export const metadata: Metadata = { title: "Reports" };

export default function Page() {
  return <PlaceholderPage title="Reports" emptyTitle="Reports are on the way" description="Summary and detailed reports of your tracked time will appear here." />;
}
