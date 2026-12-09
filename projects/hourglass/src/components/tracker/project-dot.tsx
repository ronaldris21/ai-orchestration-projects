export function ProjectDot({ color }: { color: string }) {
  return <span aria-hidden data-testid="project-dot" data-color={color} className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />;
}
