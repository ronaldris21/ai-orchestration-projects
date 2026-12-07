export type NavItem = { label: string; href: string; icon: React.ReactNode };
export type NavSection = { title?: string; items: NavItem[] };

/** The item whose route is the pathname or a parent of it. The longest matching href wins. */
export function activeNavItem(sections: NavSection[], pathname: string): NavItem | undefined {
  const matches = sections.flatMap((s) => s.items).filter((item) => pathname === item.href || pathname.startsWith(`${item.href}/`));
  return matches.sort((a, b) => b.href.length - a.href.length)[0];
}
