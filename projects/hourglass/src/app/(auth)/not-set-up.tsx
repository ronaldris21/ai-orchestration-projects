import { notSetUpHere } from "@/server/sign-in-methods";

/** For whoever runs a copy of the app: a method of this product that has no settings here. Empty in production. */
export function NotSetUp() {
  return notSetUpHere().map((line) => (
    <p key={line} className="mt-4 text-center text-sm text-muted-foreground">
      {line}
    </p>
  ));
}
