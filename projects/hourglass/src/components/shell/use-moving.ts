import { useSyncExternalStore } from "react";
import { isMoving, subscribeMoving } from "@/lib/shown-workspace";

/** True while this tab's own switch or Leave is on its way (CLK-379). */
export const useMoving = () => useSyncExternalStore(subscribeMoving, isMoving, () => false);
