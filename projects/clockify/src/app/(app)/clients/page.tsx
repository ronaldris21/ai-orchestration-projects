import type { Metadata } from "next";
import { PlaceholderPage } from "@/components/shell/placeholder-page";

export const metadata: Metadata = { title: "Clients" };

export default function Page() {
  return <PlaceholderPage title="Clients" description="The clients you track time for. Coming in a later ticket." />;
}
