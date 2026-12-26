"use client";

import { createContext, useContext } from "react";
import { openExternalUrl } from "@/lib/open-external";

export const ChatLinkContext = createContext<((url: string) => void) | undefined>(undefined);

export function useChatLink() {
  return useContext(ChatLinkContext) ?? openExternalUrl;
}
