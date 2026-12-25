import { Check } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ProductShot } from "./product-shot";
import type { Detail, Feature, Plan, Shot, SiteLink } from "./types";

const WIDTH = "mx-auto w-full max-w-6xl px-4 md:px-6";
const SECTION = "py-16 lg:py-24";
const H2 = "text-3xl font-semibold tracking-tight text-balance";
const LEAD = "leading-7 text-muted-foreground";
/** Heading on the left, its text on the right. The hero and every feature share it. */
const SPLIT = "grid gap-x-12 gap-y-3 lg:grid-cols-12";

function CallToAction({ link }: { link: SiteLink }) {
  return (
    <Link href={link.href} className={cn(buttonVariants({ size: "lg" }), "h-11 w-full px-5 text-base sm:w-auto")}>
      {link.label}
    </Link>
  );
}

type HeroProps = { title: string; text: string; action: SiteLink; note: string; shot: Shot };

export function Hero({ title, text, action, note, shot }: HeroProps) {
  return (
    <div className={cn(WIDTH, "pt-12 lg:pt-20")}>
      <div className={cn(SPLIT, "gap-y-6 lg:items-end")}>
        <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl lg:col-span-7 lg:text-6xl">{title}</h1>
        <div className="flex flex-col gap-6 lg:col-span-5">
          <p className="max-w-[55ch] text-lg leading-7 text-muted-foreground">{text}</p>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
            <CallToAction link={action} />
            <p className="text-sm text-muted-foreground">{note}</p>
          </div>
        </div>
      </div>
      <ProductShot shot={shot} className="mt-10 lg:mt-14" />
    </div>
  );
}

type FeaturesProps = { id: string; title: string; features: Feature[]; details: Detail[] };

export function Features({ id, title, features, details }: FeaturesProps) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={cn(WIDTH, SECTION)}>
      <h2 id={`${id}-title`} className={H2}>
        {title}
      </h2>
      {features.map((feature) => (
        <div key={feature.title} className="mt-12 lg:mt-16">
          <div className={SPLIT}>
            <h3 className="text-xl font-semibold tracking-tight text-balance lg:col-span-7">{feature.title}</h3>
            <p className={cn(LEAD, "max-w-[55ch] lg:col-span-5")}>{feature.text}</p>
          </div>
          <ProductShot shot={feature.shot} className="mt-6" />
        </div>
      ))}
      <ul className="mt-16 grid gap-x-12 gap-y-8 sm:grid-cols-2 lg:mt-20 lg:grid-cols-3">
        {details.map((detail) => (
          <li key={detail.title} className="border-t pt-4">
            <h3 className="font-semibold">{detail.title}</h3>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">{detail.text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

type PricingProps = { id: string; title: string; text: string; plans: Plan[]; action: SiteLink };

/** One card per plan. */
export function Pricing({ id, title, text, plans, action }: PricingProps) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="border-y bg-sidebar">
      <div className={cn(WIDTH, SECTION)}>
        <h2 id={`${id}-title`} className={H2}>
          {title}
        </h2>
        <p className={cn(LEAD, "mt-3 max-w-[55ch]")}>{text}</p>
        {plans.map((plan) => (
          <div key={plan.name} className="mt-8 grid gap-8 rounded-lg border bg-card p-6 shadow-xs lg:grid-cols-12 lg:gap-12 lg:p-8">
            <div className="flex flex-col items-start gap-4 lg:col-span-4">
              <h3 className="text-4xl font-semibold tracking-tight">{plan.name}</h3>
              <p className="text-sm leading-6 text-muted-foreground">{plan.text}</p>
              <CallToAction link={action} />
            </div>
            <ul className="grid content-start gap-x-8 gap-y-3 text-sm leading-6 sm:grid-cols-2 lg:col-span-8">
              {plan.includes.map((item) => (
                <li key={item} className="flex gap-3">
                  <Check className="mt-1 size-4 shrink-0 text-primary" aria-hidden />
                  {item}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

export function Closing({ title, action }: { title: string; action: SiteLink }) {
  return (
    <div className={cn(WIDTH, "flex flex-col gap-6 py-16 sm:flex-row sm:items-center sm:justify-between")}>
      <h2 className={H2}>{title}</h2>
      <CallToAction link={action} />
    </div>
  );
}
