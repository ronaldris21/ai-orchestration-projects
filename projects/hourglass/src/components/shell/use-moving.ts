import { useEffect, useSyncExternalStore } from "react";
import { isMoving, shellRedrawn, subscribeMoving } from "@/lib/shown-workspace";

/** True while this tab's own switch or Leave is on its way (CLK-379). `shell` is new only when the server has drawn the layout again. */
export function useMoving(shell: object): boolean {
  useEffect(shellRedrawn, [shell]);
  return useSyncExternalStore(subscribeMoving, isMoving, () => false);
}
