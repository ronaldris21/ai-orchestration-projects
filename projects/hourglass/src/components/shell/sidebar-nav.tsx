"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { activeNavItem, type NavSection } from "./nav";

type Props = { sections: NavSection[]; collapsed?: boolean; onNavigate?: () => void };

export function SidebarNav({ sections, collapsed = false, onNavigate }: Props) {
  const active = activeNavItem(sections, usePathname());
  return (
    <nav aria-label="Main" className="flex flex-col gap-6 px-2 py-4">
      {sections.map((section, i) => (
        <div key={section.title ?? i} className="flex flex-col gap-1">
          {section.title && !collapsed && (
            <p className="px-3 pb-1 text-xs font-medium tracking-[0.04em] text-muted-foreground uppercase">{section.title}</p>
          )}
          {section.items.map((item) => {
            const isActive = active?.href === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                aria-current={isActive ? "page" : undefined}
                title={collapsed ? item.label : undefined}
                className={cn(
                  "flex h-9 items-center gap-3 rounded-md px-3 text-sm text-sidebar-foreground outline-none transition-colors duration-(--duration-fast) hover:bg-sidebar-accent/60 focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar [&_svg]:size-5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground",
                  isActive && "bg-sidebar-accent font-medium text-sidebar-accent-foreground hover:bg-sidebar-accent [&_svg]:text-sidebar-primary",
                  collapsed && "justify-center px-0",
                )}
              >
                <span aria-hidden className="flex">
                  {item.icon}
                </span>
                <span className={cn(collapsed && "sr-only")}>{item.label}</span>
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
