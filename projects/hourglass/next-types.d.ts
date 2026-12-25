// Next writes next-env.d.ts only on `next dev` or `next build`. These are the type references it puts there that need
// no build, tracked so that `pnpm typecheck` passes on a fresh checkout: image imports need the second one (CLK-429).
/// <reference types="next" />
/// <reference types="next/image-types/global" />
