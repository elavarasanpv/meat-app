import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/**
 * Which bakery reply the customer has already opened, per custom cake request, saved on the phone.
 * A reply is told apart by what it says (state, price, advance, time), so a new or changed reply
 * shows as "New reply" again until it is opened.
 */
type State = { seen: Record<string, string>; mark: (id: string, key: string) => void };

export const useCakeSeen = create<State>()(
  persist(
    (set) => ({
      seen: {},
      mark: (id, key) => set((s) => (s.seen[id] === key ? s : { seen: { ...s.seen, [id]: key } })),
    }),
    { name: "cake-seen", storage: createJSONStorage(() => AsyncStorage) },
  ),
);

/** What a reply says, in one string: it changes whenever the bakery's answer does. */
export const replyKey = (r: { status: string; price: number | null; advance: number | null; deliver: { startsAt: string } | null }) =>
  `${r.status}:${r.price ?? ""}:${r.advance ?? ""}:${r.deliver?.startsAt ?? ""}`;

/** A reply waits on the customer (agree, or pay the advance) and has not been opened yet. */
export const isNewReply = (r: { id: string; status: string; price: number | null; advance: number | null; deliver: { startsAt: string } | null }, seen: Record<string, string>) =>
  (r.status === "quoted" || r.status === "accepted" || r.status === "declined") && seen[r.id] !== replyKey(r);
