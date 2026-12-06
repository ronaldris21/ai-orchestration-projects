import type { Metadata } from "next";
import { EntryList } from "@/components/tracker/entry-list";

export const metadata: Metadata = { title: "Time tracker" };

export default function Page() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold tracking-tight">Time tracker</h1>
      <EntryList />
    </div>
  );
}
