"use client";

import { Button } from "@opencoven/ui/components/ui/button";
import { MarketplaceLogo } from "@/components/marketplace/marketplace-logo";
import type { MarketplaceLogoIdentity } from "@/lib/marketplace-logo";

export function MarketplaceEntryButton({ id, name, description, logo, onOpen }: {
  id: string;
  name: string;
  description: string;
  logo?: MarketplaceLogoIdentity;
  onOpen: () => void;
}) {
  return (
    <Button
      variant="ghost"
      onClick={onOpen}
      className="h-auto min-h-[var(--touch-target)] min-w-0 max-w-full shrink justify-start gap-3 self-start p-1 text-left"
    >
      <MarketplaceLogo id={id} displayName={name} logo={logo} />
      <span className="min-w-0">
        <span className="block truncate text-[length:var(--text-md)] font-semibold text-[var(--text-primary)]">{name}</span>
        <span className="block truncate text-[length:var(--text-sm)] font-normal text-[var(--text-muted)]">{description}</span>
      </span>
    </Button>
  );
}
