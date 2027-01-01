import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { Fragment } from "react";
import type { LegalRow, LegalSection, SiteLink } from "./types";

const HEAD = "px-4 py-2 text-left text-xs font-medium text-muted-foreground";
const CELL = "px-4 py-3 align-top max-sm:block max-sm:py-1 max-sm:first:pt-3 max-sm:last:pb-3";
/** On a narrow screen the column names move into the cells. */
const LABEL = "block text-xs font-medium text-muted-foreground sm:hidden";

type Props = { title: string; draft: string | null; updated: string; columns: LegalRow; sections: LegalSection[] };

/** A page of legal text: the draft notice first, then the title and its parts. Every word comes from the caller. */
export function LegalPage({ title, draft, updated, columns, sections }: Props) {
  return (
    <article className="mx-auto w-full max-w-6xl px-4 py-8 md:px-6 lg:py-12">
      {draft && (
        <p className="mb-8 flex max-w-[65ch] items-start gap-3 rounded-lg border bg-card p-4 text-sm leading-6 font-medium">
          <TriangleAlert className="mt-1 size-4 shrink-0 text-warning" aria-hidden />
          {draft}
        </p>
      )}
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-1 text-xs text-muted-foreground">{updated}</p>
      {sections.map((section) => (
        <section key={section.title} className="mt-8">
          <h2 className="text-base font-semibold">{section.title}</h2>
          {section.paragraphs?.map((paragraph) => (
            <p key={paragraph} className="mt-2 max-w-[65ch] text-sm leading-6">
              {paragraph}
            </p>
          ))}
          {section.rows && <Rows label={section.title} columns={columns} rows={section.rows} />}
        </section>
      ))}
    </article>
  );
}

/** A table from 640 px, and a list below that. */
function Rows({ label, columns, rows }: { label: string; columns: LegalRow; rows: LegalRow[] }) {
  return (
    <table aria-label={label} className="mt-3 w-full max-w-4xl rounded-lg border bg-card text-sm leading-6 wrap-anywhere max-sm:block sm:table-fixed">
      <thead className="max-sm:hidden">
        <tr className="bg-muted/50">
          <th scope="col" className={HEAD}>
            {columns.what}
          </th>
          <th scope="col" className={HEAD}>
            {columns.why}
          </th>
          <th scope="col" className={HEAD}>
            {columns.kept}
          </th>
        </tr>
      </thead>
      <tbody className="max-sm:block">
        {rows.map((row) => (
          <tr key={row.what} className="border-t max-sm:block max-sm:first:border-t-0">
            <td className={`${CELL} font-medium`}>{row.what}</td>
            <td className={CELL}>
              <span className={LABEL}>{columns.why}</span>
              {row.why}
            </td>
            <td className={CELL}>
              <span className={LABEL}>{columns.kept}</span>
              {row.kept}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** One sentence with its links, for under a form. They open in a new tab, so a half-filled form stays. */
export function LegalNotice({ lead, and, links }: { lead: string; and: string; links: SiteLink[] }) {
  return (
    <p className="text-center text-xs leading-5 text-muted-foreground">
      {lead}{" "}
      {links.map(({ label, href }, i) => (
        <Fragment key={href}>
          {i > 0 && ` ${and} `}
          <Link href={href} target="_blank" className="rounded-sm whitespace-nowrap underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            {label}
          </Link>
        </Fragment>
      ))}
      .
    </p>
  );
}
