import type { Metadata } from "next";
import { PlaceholderPage } from "@/components/shell/placeholder-page";

export const metadata: Metadata = { title: "Calendar" };

export default function Page() {
  return <PlaceholderPage title="Calendar" emptyTitle="Calendar is on the way" description="Your time entries will appear here by day and week." />;
}
