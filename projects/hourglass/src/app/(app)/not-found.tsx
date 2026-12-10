import type { Metadata } from "next";
import { NotFoundView } from "@/components/not-found-view";

export const metadata: Metadata = { title: "Page not found" };

export default function AppNotFound() {
  return <NotFoundView scope="app" />;
}
