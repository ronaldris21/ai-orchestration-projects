import type { Metadata } from "next";
import { LegalPage } from "@/components/marketing/legal-page";
import { DRAFT_NOTICE, LEGAL, LEGAL_COLUMNS, TERMS, UPDATED_LABEL } from "@/config/legal";

const TITLE = "Terms";
export const metadata: Metadata = { title: TITLE, robots: LEGAL.draft ? { index: false } : undefined };

export default function TermsPage() {
  return <LegalPage title={TITLE} draft={LEGAL.draft ? DRAFT_NOTICE : null} updated={`${UPDATED_LABEL} ${LEGAL.updated}`} columns={LEGAL_COLUMNS} sections={TERMS} />;
}
