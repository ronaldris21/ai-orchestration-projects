import type { Metadata } from "next";
import { LegalPage } from "@/components/marketing/legal-page";
import { DRAFT_NOTICE, LEGAL, LEGAL_COLUMNS, PRIVACY, UPDATED_LABEL } from "@/config/legal";

const TITLE = "Privacy";
export const metadata: Metadata = { title: TITLE, robots: LEGAL.draft ? { index: false } : undefined };

export default function PrivacyPage() {
  return <LegalPage title={TITLE} draft={LEGAL.draft ? DRAFT_NOTICE : null} updated={`${UPDATED_LABEL} ${LEGAL.updated}`} columns={LEGAL_COLUMNS} sections={PRIVACY} />;
}
