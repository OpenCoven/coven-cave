"use client";

import { Button as CovenButton } from "@opencoven/ui/components/ui/button";

import { useCallback, useContext, useId, useMemo, useRef, type ReactNode, type RefObject } from "react";
import { DialogSurface } from "@opencoven/ui/components/ui/dialog-surface";
import { createPortal } from "react-dom";
import { Icon } from "@/lib/icon";
import {
  FocusTrapPortalLayersContext,
  PortalLayerDepthContext,
  PortalLayerRootContext,
  useFocusTrap,
  usePortalLayerRootId,
} from "@/lib/use-focus-trap";

type ModalProps = {
  open: boolean;
  onClose: () => void;
  /** Standalone visible title for a dialog without a breadcrumb. */
  title?: string;
  /** Breadcrumb-style header. Final segment renders bold. */
  breadcrumb?: ReactNode[];
  /** Footer pills row (left side). Use PropertyPill instances. */
  footerPills?: ReactNode;
  /** Footer actions (right side). Typically Cancel + primary action. */
  footerActions?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  /** Click-outside dismiss (default true). */
  dismissOnBackdrop?: boolean;
  /** Escape-key dismiss (default true). Pass `{!busy}` while a submit is in
   *  flight so Esc can't close the dialog mid-mutation — the focus trap
   *  itself stays active either way; only dismissal is gated. */
  dismissOnEscape?: boolean;
  /** Accessible label when there is no breadcrumb. */
  ariaLabel?: string;
  /** Description element inside the modal body. */
  ariaDescribedBy?: string;
  /** Explicit keyboard cycle for dialogs made entirely of standard controls. */
  cycleTabFocus?: boolean;
  /** Preferred first control for keyboard entry when the dialog opens. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  returnFocusTo?: RefObject<HTMLElement | null>;
  /** Called with the complete backdrop layer once mounted, and null on
   *  unmount. This lets a caller register the whole Modal — including backdrop
   *  presses — with an owning portaled layer such as Popover. */
  onLayerElement?: (el: HTMLDivElement | null) => void;
};

export function Modal({
  open,
  onClose,
  title,
  breadcrumb,
  footerPills,
  footerActions,
  children,
  wide,
  dismissOnBackdrop = true,
  dismissOnEscape = true,
  ariaLabel,
  ariaDescribedBy,
  cycleTabFocus = false,
  initialFocusRef,
  returnFocusTo,
  onLayerElement,
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const portalLayerElementsRef = useRef<Map<HTMLElement, number>>(new Map());
  const ownerLayerDepth = useContext(PortalLayerDepthContext);
  const portalLayerRootId = usePortalLayerRootId();
  const headingId = useId();
  const hasHeading = Boolean(title || breadcrumb);
  const setLayerElement = useCallback(
    (el: HTMLDivElement | null) => {
      onLayerElement?.(el);
    },
    [onLayerElement],
  );
  const portalLayers = useMemo(
    () => ({
      register: (el: HTMLElement) => {
        portalLayerElementsRef.current.set(
          el,
          (portalLayerElementsRef.current.get(el) ?? 0) + 1,
        );
        return () => {
          const next = (portalLayerElementsRef.current.get(el) ?? 1) - 1;
          if (next === 0) portalLayerElementsRef.current.delete(el);
          else portalLayerElementsRef.current.set(el, next);
        };
      },
      contains: (node: Node | null) => {
        if (!node) return false;
        for (const el of portalLayerElementsRef.current.keys()) if (el.contains(node)) return true;
        return false;
      },
      elements: () => Array.from(portalLayerElementsRef.current.keys()),
    }),
    [],
  );

  // Keep the trap active regardless of dismissability — an undefined onEscape
  // makes Esc a no-op without releasing Tab cycling or focus return.
  useFocusTrap(open, dialogRef, {
    onEscape: dismissOnEscape ? onClose : undefined,
    returnFocusTo,
    portalLayers,
    portalRootId: portalLayerRootId,
    cycleTabFocus,
    initialFocusRef,
  });

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={setLayerElement}
      className="ui-modal-backdrop"
      onClick={dismissOnBackdrop ? onClose : undefined}
      role="presentation"
    >
      <DialogSurface
        ref={dialogRef}
        className={`ui-modal${wide ? " ui-modal--wide" : ""}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={hasHeading ? headingId : undefined}
        aria-label={hasHeading ? undefined : ariaLabel}
        aria-describedby={ariaDescribedBy}
        tabIndex={-1}
      >
        <FocusTrapPortalLayersContext.Provider value={portalLayers}>
          <PortalLayerRootContext.Provider value={portalLayerRootId}>
            <PortalLayerDepthContext.Provider value={ownerLayerDepth + 1}>
              {hasHeading ? (
                <header className="ui-modal-header">
                  {title ? (
                    <h2 className="ui-modal-title" id={headingId}>{title}</h2>
                  ) : (
                    <div className="ui-modal-header-breadcrumb" id={headingId}>
                      {breadcrumb?.map((segment, i) => (
                        <span key={i} className="contents">
                          {i > 0 ? (
                            <span className="ui-modal-header-breadcrumb-sep" aria-hidden>
                              ›
                            </span>
                          ) : null}
                          {i === breadcrumb.length - 1 ? <strong>{segment}</strong> : <span>{segment}</span>}
                        </span>
                      ))}
                    </div>
                  )}
                  <CovenButton variant="ghost"
                    type="button"
                    className="ui-modal-close focus-ring"
                    onClick={onClose}
                    aria-label="Close"
                  >
                    <Icon name="ph:x" width={14} />
                  </CovenButton>
                </header>
              ) : null}

              <div className="ui-modal-body">{children}</div>

              {footerPills || footerActions ? (
                <footer className="ui-modal-footer">
                  <div className="ui-modal-footer-pills">{footerPills}</div>
                  <div className="ui-modal-footer-actions">{footerActions}</div>
                </footer>
              ) : null}
            </PortalLayerDepthContext.Provider>
          </PortalLayerRootContext.Provider>
        </FocusTrapPortalLayersContext.Provider>
      </DialogSurface>
    </div>,
    document.body,
  );
}
