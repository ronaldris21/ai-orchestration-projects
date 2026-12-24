import { useRef, useState } from "react";
import { applyPick, type PickChange, type PickState } from "./picker-options";

const EMPTY: PickState = { project: null, tags: [], billable: false };

/** The project, tags and `$` of an entry that isn't saved yet (the manual form). `$` follows the project until it is toggled. */
export function usePickState() {
  const [picked, setPicked] = useState(EMPTY);
  const touched = useRef(false);
  return {
    picked,
    /** Whether `$` was toggled since the last reset. */
    billableToggled: () => touched.current,
    pick: (change: PickChange) => setPicked((prev) => applyPick(prev, change, touched.current)?.state ?? prev),
    toggleBillable: () => {
      touched.current = true;
      setPicked((prev) => ({ ...prev, billable: !prev.billable }));
    },
    reset: () => {
      touched.current = false;
      setPicked(EMPTY);
    },
  };
}
