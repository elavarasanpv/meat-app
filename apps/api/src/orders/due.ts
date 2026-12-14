/**
 * What is still to be paid at the door: the order amount minus an advance the
 * customer already paid to the shop (a custom cake). For every other order the
 * advance is 0, so this is the order amount as before.
 */
export function dueAtDoor(o: { est_amount?: unknown; final_amount?: unknown; advance_paid?: unknown }): number {
  return Math.max(0, Number(o.final_amount ?? o.est_amount ?? 0) - Number(o.advance_paid ?? 0));
}
