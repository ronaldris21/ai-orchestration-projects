import type { Metadata } from "next";
import { PlaceholderPage } from "@/components/shell/placeholder-page";

export const metadata: Metadata = { title: "Team" };

export default function Page() {
  return <PlaceholderPage title="Team" description="Invite people to your workspace. Coming in a later ticket." />;
}
