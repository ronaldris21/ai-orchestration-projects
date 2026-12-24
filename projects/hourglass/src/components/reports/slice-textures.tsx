/**
 * One fill per slice of the share chart: its colour and a texture of its own, so two slices never differ by colour
 * alone. The legend's swatches point at the same patterns, in the same units.
 */
const TEXTURES: (React.ReactNode | null)[] = [
  null,
  <path key="slash" d="M-1 1L1 -1M0 2L2 0M1 3L3 1" />,
  <circle key="dot" cx="1" cy="1" r="0.4" />,
  <path key="across" d="M0 1H2" />,
  <path key="cross" d="M0 0L2 2M2 0L0 2" />,
  <path key="down" d="M1 0V2" />,
  <path key="back" d="M-1 1L1 3M0 0L2 2M1 -1L3 1" />,
  <path key="grid" d="M0 1H2M1 0V2" />,
  <circle key="ring" cx="1" cy="1" r="0.7" fill="none" />,
];

export const textureFill = (id: string, index: number) => `url(#${id}-${index})`;

export function SliceTextures({ id, colors }: { id: string; colors: string[] }) {
  return (
    <defs>
      {colors.map((color, i) => (
        <pattern key={i} id={`${id}-${i}`} width="2" height="2" patternUnits="userSpaceOnUse">
          <rect width="2" height="2" style={{ fill: color }} />
          <g style={{ stroke: "var(--card)", fill: "var(--card)" }} strokeWidth="0.35">
            {TEXTURES[i % TEXTURES.length]}
          </g>
        </pattern>
      ))}
    </defs>
  );
}
