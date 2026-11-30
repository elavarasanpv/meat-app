import { create } from "zustand";

type Vertical = "meat" | "grocery";

/**
 * The delivery time the customer picked (its start), per category. The cart
 * and checkout both read it, so a time picked in one shows in the other.
 * Not kept across restarts: slots fill up and pass.
 */
export const usePickedSlot = create<{ meat: string | null; grocery: string | null; set: (v: Vertical, startsAt: string | null) => void }>()((set) => ({
  meat: null,
  grocery: null,
  set: (v, startsAt) => set({ [v]: startsAt }),
}));
