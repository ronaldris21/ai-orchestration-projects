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
    <div className={cn(WIDTH, "pt-12 lg:pt-16")}>
      <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl lg:text-6xl">{title}</h1>
      <p className="mt-4 max-w-[60ch] text-lg leading-7 text-muted-foreground lg:mt-6">{text}</p>
      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
        <CallToAction link={action} />
        <p className="text-sm text-muted-foreground">{note}</p>
      </div>
      <ProductShot shot={shot} className="mt-10 lg:mt-12" priority />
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
        <div key={feature.title} className="mt-20 first-of-type:mt-10 lg:mt-28">
          <div className="grid gap-x-12 gap-y-3 lg:grid-cols-12">
            <h3 className="text-xl font-semibold tracking-tight text-balance lg:col-span-5">{feature.title}</h3>
            <p className={cn(LEAD, "max-w-[60ch] lg:col-span-7")}>{feature.text}</p>
          </div>
          <ProductShot shot={feature.shot} className="mt-6" />
        </div>
      ))}
      <ul className="mt-20 grid gap-x-12 gap-y-8 sm:grid-cols-2 lg:mt-28 lg:grid-cols-3">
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

type PricingProps = { id: string; title: string; plans: Plan[]; action: SiteLink };

/** One card per plan. */
export function Pricing({ id, title, plans, action }: PricingProps) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="border-t bg-sidebar">
      <div className={cn(WIDTH, SECTION)}>
        <h2 id={`${id}-title`} className={H2}>
          {title}
        </h2>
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
