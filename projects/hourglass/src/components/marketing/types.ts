import type { StaticImageData } from "next/image";

export type SiteLink = { label: string; href: string };

type ShotFiles = { wide: StaticImageData; tablet: StaticImageData; phone: StaticImageData };
/** One product picture: the same screen taken at three widths, in each theme, so its text stays readable. */
export type Shot = { alt: string; light: ShotFiles; dark: ShotFiles };

export type Feature = { title: string; text: string; shot: Shot };
export type Detail = { title: string; text: string };
export type Plan = { name: string; text: string; includes: string[] };

export type LegalRow = { what: string; why: string; kept: string };
/** One part of a legal page: a title, then sentences, rows of what is kept, or both. */
export type LegalSection = { title: string; paragraphs?: string[]; rows?: LegalRow[] };
