import type { Metadata } from "next";
import { LegalPage } from "@/components/marketing/legal-page";
import { LEGAL, LEGAL_PAGE, PRIVACY } from "@/config/legal";

const TITLE = "Privacy";
export const metadata: Metadata = { title: TITLE, robots: LEGAL.draft ? { index: false } : undefined };

export default function PrivacyPage() {
  return <LegalPage title={TITLE} {...LEGAL_PAGE} sections={PRIVACY} />;
}
