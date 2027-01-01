import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LegalNotice } from "@/components/marketing/legal-page";
import { SIGNUP_NOTICE } from "@/config/legal";
import { getSession } from "@/server/context";
import { previewInviteByToken } from "@/server/signup";
import { safeNext } from "@/server/request";
import { SignupForm } from "./signup-form";

export const metadata: Metadata = { title: "Sign up" };

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ invite?: string; next?: string }> }) {
  const { invite, next } = await searchParams;
  if (await getSession()) redirect(safeNext(next));
  const preview = invite ? await previewInviteByToken(invite) : null;
  const invited = preview && invite ? { token: invite, workspaceName: preview.workspaceName, email: preview.email } : undefined;
  return <SignupForm invite={invited} footnote={<LegalNotice {...SIGNUP_NOTICE} />} />;
}
