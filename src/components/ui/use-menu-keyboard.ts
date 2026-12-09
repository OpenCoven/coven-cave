"use client";

import { useCallback, useEffect, useRef, type KeyboardEvent } from "react";

const ENABLED_MENU_ITEM_SELECTOR =
  '[role="menuitem"]:not(:disabled):not([aria-disabled="true"]), [role="menuitemradio"]:not(:disabled):not([aria-disabled="true"]), [role="menuitemcheckbox"]:not(:disabled):not([aria-disabled="true"])';

export function useMenuKeyboard(open: boolean, onOpenChange: (open: boolean) => void) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const keyboardOpenRequested = useRef(false);

  const getEnabledItems = useCallback(
    () =>
      Array.from(
        menuRef.current?.querySelectorAll<HTMLElement>(ENABLED_MENU_ITEM_SELECTOR) ?? [],
      ),
    [],
  );

  const focusFirstEnabledItem = useCallback(() => {
    keyboardOpenRequested.current = false;
    getEnabledItems()[0]?.focus();
  }, [getEnabledItems]);

  // The menu is portaled, so keyboard focus must wait until its DOM has mounted.
  // Pointer-opened menus keep focus on the trigger for the light-dismiss pattern.
  useEffect(() => {
    if (!open || !keyboardOpenRequested.current) return;
    const focusFrame = requestAnimationFrame(focusFirstEnabledItem);
    return () => cancelAnimationFrame(focusFrame);
  }, [focusFirstEnabledItem, open]);

  const onTriggerKeyDown = useCallback(
    (e: KeyboardEvent<HTMLButtonElement>) => {
      if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
        keyboardOpenRequested.current = true;
        e.stopPropagation();
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (open) {
          requestAnimationFrame(focusFirstEnabledItem);
        } else {
          onOpenChange(true);
        }
      }
    },
    [focusFirstEnabledItem, open, onOpenChange],
  );

  const onBodyKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      const items = getEnabledItems();
      if (items.length === 0) return;
      e.preventDefault();
      e.stopPropagation();

      const currentIndex = items.indexOf(document.activeElement as HTMLElement);
      let nextIndex: number;
      if (e.key === "Home") nextIndex = 0;
      else if (e.key === "End") nextIndex = items.length - 1;
      else if (e.key === "ArrowDown") nextIndex = (currentIndex + 1) % items.length;
      else nextIndex = currentIndex <= 0 ? items.length - 1 : currentIndex - 1;
      items[nextIndex]?.focus();
    },
    [getEnabledItems],
  );

  function onTriggerPointerDown() {
    keyboardOpenRequested.current = false;
  }

  return { menuRef, onTriggerKeyDown, onTriggerPointerDown, onBodyKeyDown };
}
