import type { Metadata } from "next";
import { Closing, Features, Hero, Pricing } from "@/components/marketing/sections";
import { CLOSING, CREATE_ACCOUNT, FEATURES, HERO, META, PRICING } from "@/config/landing";

export const metadata: Metadata = { title: { absolute: META.title }, description: META.description };

/** The public page at `/`. src/proxy.ts sends anyone with a session cookie to the app before it renders. */
export default function LandingPage() {
  return (
    <>
      <Hero {...HERO} action={CREATE_ACCOUNT} />
      <Features id="features" {...FEATURES} />
      <Pricing id="pricing" {...PRICING} action={CREATE_ACCOUNT} />
      <Closing {...CLOSING} action={CREATE_ACCOUNT} />
    </>
  );
}
