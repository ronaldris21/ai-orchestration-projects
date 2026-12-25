import type { StaticImageData } from "next/image";

export type SiteLink = { label: string; href: string };

type ShotFiles = { wide: StaticImageData; phone: StaticImageData };
/** One product picture: a wide and a phone version of the same screen, in each theme. */
export type Shot = { alt: string; light: ShotFiles; dark: ShotFiles };

export type Feature = { title: string; text: string; shot: Shot };
export type Detail = { title: string; text: string };
export type Plan = { name: string; text: string; includes: string[] };
