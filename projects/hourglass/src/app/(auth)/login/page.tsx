import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/server/context";
import { safeNext } from "@/server/request";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  if (await getSession()) redirect(safeNext(next));
  return <LoginForm next={next ? safeNext(next) : undefined} />;
}
