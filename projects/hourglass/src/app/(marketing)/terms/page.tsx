import type { Metadata } from "next";
import { LegalPage } from "@/components/marketing/legal-page";
import { LEGAL, LEGAL_PAGE, TERMS } from "@/config/legal";

const TITLE = "Terms";
export const metadata: Metadata = { title: TITLE, robots: LEGAL.draft ? { index: false } : undefined };

export default function TermsPage() {
  return <LegalPage title={TITLE} {...LEGAL_PAGE} sections={TERMS} />;
}
