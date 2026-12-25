/** A control of the row beside this one, else the list's heading: somewhere visible once this row is gone. */
export function neighborOf(itemId: string, headingId: string): HTMLElement | null {
  const row = document.querySelector(`[data-item-id="${itemId}"]`);
  const beside = row?.nextElementSibling ?? row?.previousElementSibling;
  return beside?.querySelector<HTMLElement>("button") ?? document.getElementById(headingId);
}
