import Link from "next/link";
import { PageContainer } from "@/components/layout/page";
import { StatusFrame, StatusPage } from "@/components/status-page";
import { buttonVariants } from "@/components/ui/button";
import { HOME_HREF } from "@/config/navigation";
import { cn } from "@/lib/utils";

/** "app" renders inside the shell (which supplies `main`); "root" has no shell, so it brings its own frame and logo. */
export function NotFoundView({ scope }: { scope: "app" | "root" }) {
  const page = (
    <StatusPage
      tone="not-found"
      title="Page not found"
      description="The link may be broken, or the page may have moved."
      actions={
        <Link href={HOME_HREF} className={cn(buttonVariants({ size: "lg" }), "w-full sm:w-auto")}>
          Go to Time tracker
        </Link>
      }
    />
  );
  return scope === "root" ? (
    <StatusFrame>{page}</StatusFrame>
  ) : (
    <PageContainer className="pt-12 md:pt-12">{page}</PageContainer>
  );
}
