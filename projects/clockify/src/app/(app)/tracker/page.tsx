import type { Metadata } from "next";
import { PlaceholderPage } from "@/components/shell/placeholder-page";

export const metadata: Metadata = { title: "Time tracker" };

export default function Page() {
  return <PlaceholderPage title="Time tracker" description="Start a timer or add time manually. Coming in a later ticket." />;
}
