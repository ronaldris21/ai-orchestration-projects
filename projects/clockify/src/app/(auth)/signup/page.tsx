import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { getSession } from "@/server/context";
import { previewInvite } from "@/server/members";
import { safeNext } from "@/server/request";
import { SignupForm } from "./signup-form";

export const metadata: Metadata = { title: "Sign up" };

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ invite?: string; next?: string }> }) {
  const { invite, next } = await searchParams;
  if (await getSession()) redirect(safeNext(next));
  const preview = invite ? await previewInvite(getDb(), invite) : null;
  return <SignupForm invite={preview && invite ? { token: invite, workspaceName: preview.workspaceName, email: preview.email } : undefined} />;
}
