/** Our own "are you sure?" box, used instead of the browser's confirm(). */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Btn } from "./kit";
import { IconAlert } from "./icons";

type Ask = {
  title: string;
  body?: ReactNode;
  /** Wording on the button that goes ahead. */
  yes?: string;
  no?: string;
  /** Red button, for deleting or anything that cannot be undone. */
  danger?: boolean;
};

let open: (a: Ask, done: (ok: boolean) => void) => void = (_a, done) => done(false);

/** Ask before doing something. Resolves true when the admin goes ahead. */
export const ask = (a: Ask) => new Promise<boolean>((done) => open(a, done));

/** Mounted once at the top of the app. */
export function ConfirmHost() {
  const [cur, setCur] = useState<{ a: Ask; done: (ok: boolean) => void } | null>(null);
  const yesRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    open = (a, done) =>
      setCur((prev) => {
        prev?.done(false);
        return { a, done };
      });
    return () => {
      open = (_a, done) => done(false);
    };
  }, []);
  const answer = (ok: boolean) => {
    cur?.done(ok);
    setCur(null);
  };
  useEffect(() => {
    if (!cur) return;
    yesRef.current?.querySelector("button")?.focus();
    const h = (e: KeyboardEvent) => e.key === "Escape" && answer(false);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [cur]);
  if (!cur) return null;
  const { a } = cur;
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-6" role="alertdialog" aria-modal="true" aria-label={a.title}>
      <div className="absolute inset-0 bg-ink/40 backdrop-blur-[2px]" onClick={() => answer(false)} />
      <div className="relative w-full rounded-t-2xl bg-surface p-5 shadow-2xl sm:max-w-md sm:rounded-2xl">
        <div className="flex items-start gap-3">
          <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${a.danger ? "bg-bad/10 text-bad" : "bg-tint text-primary"}`}>
            <IconAlert size={19} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[16px] font-extrabold leading-snug">{a.title}</div>
            {a.body && <div className="mt-1 text-[13px] leading-relaxed text-muted">{a.body}</div>}
          </div>
        </div>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Btn className="px-4 py-2 text-[13px]" onClick={() => answer(false)}>
            {a.no ?? "Cancel"}
          </Btn>
          <div ref={yesRef} className="contents">
            <Btn kind="primary" className={`px-4 py-2 text-[13px] ${a.danger ? "!border-bad !bg-bad hover:!opacity-90" : ""}`} onClick={() => answer(true)}>
              {a.yes ?? "Yes"}
            </Btn>
          </div>
        </div>
      </div>
    </div>
  );
}
