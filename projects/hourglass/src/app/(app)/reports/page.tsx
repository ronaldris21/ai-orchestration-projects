import type { Metadata } from "next";
import { PlaceholderPage } from "@/components/shell/placeholder-page";

export const metadata: Metadata = { title: "Reports" };

export default function Page() {
  return <PlaceholderPage title="Reports" description="Summary and detailed reports of tracked time. Coming in a later ticket." />;
}
