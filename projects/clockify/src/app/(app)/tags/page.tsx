import type { Metadata } from "next";
import { PlaceholderPage } from "@/components/shell/placeholder-page";

export const metadata: Metadata = { title: "Tags" };

export default function Page() {
  return <PlaceholderPage title="Tags" description="Label time entries with tags. Coming in a later ticket." />;
}
