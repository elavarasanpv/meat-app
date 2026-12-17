import type { ReactNode } from "react";

/** Web app only (WebSafeArea.web.tsx); the phone app uses the real safe areas unchanged. */
export function WebSafeArea({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
