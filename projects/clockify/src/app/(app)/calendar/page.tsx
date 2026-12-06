import type { Metadata } from "next";
import { PlaceholderPage } from "@/components/shell/placeholder-page";

export const metadata: Metadata = { title: "Calendar" };

export default function Page() {
  return <PlaceholderPage title="Calendar" description="See your time entries on a calendar. Coming in a later ticket." />;
}
