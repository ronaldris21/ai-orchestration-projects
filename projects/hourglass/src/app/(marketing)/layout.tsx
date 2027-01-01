import { Logo } from "@/components/brand/logo";
import { SiteFrame } from "@/components/marketing/site-frame";
import { LOG_IN, SECTIONS, SIGN_UP, TAGLINE } from "@/config/landing";
import { LEGAL_LINKS } from "@/config/legal";

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <SiteFrame brand={<Logo />} sections={SECTIONS} logIn={LOG_IN} signUp={SIGN_UP} legal={LEGAL_LINKS} tagline={TAGLINE}>
      {children}
    </SiteFrame>
  );
}
