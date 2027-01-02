import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/server/context";
import { safeNext } from "@/server/request";
import { signIn } from "@/server/sign-in-methods";
import { NotSetUp } from "../not-set-up";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  if (await getSession()) redirect(safeNext(next));
  return (
    <>
      {signIn().password.on ? <LoginForm next={next ? safeNext(next) : undefined} /> : <h1 className="text-xl font-semibold">Log in</h1>}
      <NotSetUp />
    </>
  );
}
