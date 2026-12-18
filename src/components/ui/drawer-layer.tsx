"use client";

import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/** Keep host-owned drawer content above the shell and below nested popovers. */
export function DrawerLayer({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="ui-modal-backdrop ui-drawer-layer" onClick={onClose}>
      {children}
    </div>,
    document.body,
  );
}
