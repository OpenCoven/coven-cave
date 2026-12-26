"use client";

import { useEffect, useMemo, useRef, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { MobileBottomTabs } from "@/components/mobile-bottom-tabs";
import { FamiliarColumn } from "@/components/familiar-column";
import { useFamiliarRoster } from "@/lib/use-familiar-roster";
import { useResolvedFamiliars } from "@/lib/familiar-resolve";
import { selectGlobalFamiliar, useGlobalFamiliarScope } from "@/lib/use-global-familiar-scope";
import { Shell, type ShellHandle, type ShellNavPolicy } from "@/components/shell";
import { SidebarFooter, type SidebarFooterDestination } from "@/components/sidebar-footer";
import { SidebarSection } from "@/components/sidebar-section";
import { useRovingTabIndex } from "@/lib/use-roving-tabindex";
import { Icon, CAVE_ICON_SIZE } from "@/lib/icon";
import { sidebarSectionFor } from "@/lib/workspace-navigation";
import { sidebarDestinations } from "@/lib/workspace-destination-policy";
import "@/styles/analytics-page-shell.css";
import { platformizeHint, useKeySymbols } from "@/lib/platform-keys";

function activeFooterDestination(pathname: string): SidebarFooterDestination {
  if (pathname.startsWith("/dashboard")) return "dashboard";
  if (pathname.startsWith("/settings")) return "settings";
  return null;
}

/**
 * Settings opens with the left rail collapsed (#6083): it is a full-width
 * form, not a place people navigate from. `visit-collapsed` collapses the rail
 * on arrival without reading or writing the remembered rail preference, so
 * opening the rail inside Settings is a one-off, and every other destination
 * keeps the state the person left it in.
 */
function destinationNavPolicy(pathname: string): ShellNavPolicy {
  return pathname.startsWith("/settings") ? "visit-collapsed" : "remembered";
}

function destinationTitle(pathname: string): string {
  if (pathname.endsWith("/analytics")) return "Familiar analytics";
  if (pathname.startsWith("/dashboard/familiars/") && pathname.endsWith("/profile")) {
    return "Familiar profile";
  }
  if (pathname === "/dashboard/familiars/growth") return "Familiar growth";
  if (pathname.startsWith("/dashboard")) return "Dashboard";
  if (pathname.startsWith("/settings")) return "Settings";
  if (pathname.startsWith("/weaves")) return "Weaves";
  if (pathname.startsWith("/proposals")) return "Proposals";
  if (pathname.startsWith("/daily-report")) return "Daily report";
  if (pathname.startsWith("/profile")) return "Profile";
  return "Coven";
}

function DestinationSidebar({ pathname }: { pathname: string }) {
  const router = useRouter();
  const keys = useKeySymbols();
  const navScrollRef = useRef<HTMLDivElement | null>(null);
  useRovingTabIndex({
    containerRef: navScrollRef,
    itemSelector: ".sidebar-folder-row",
    orientation: "vertical",
  });

  // The New chat control carries the workspace rail's ⌘N hint, so the shortcut
  // has to work here too. There is no workspace mounted to hand a compose to,
  // so it goes where the control goes: a new chat in the workspace.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const meta = event.metaKey || event.ctrlKey;
      if (!meta || event.altKey || event.shiftKey || event.defaultPrevented) return;
      if (event.key.toLowerCase() === "n") {
        event.preventDefault();
        router.push("/?mode=chat");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  // Same grouping as the workspace rail (cave-fh9so): Navigation, then Explore
  // for the quiet destinations. Settings and Dashboard render through this
  // shell, and a flat list here made them the two pages whose sidebar did not
  // match the rest of the app.
  //
  // These client links keep document-owned drafts alive between standalone
  // routes and the workspace, while retaining ordinary anchor semantics and
  // the shared navigation registry.
  //
  // The rows are the workspace rail's own list (sidebarDestinations), so the
  // two show the same destinations in the same order (#6724).
  const destinations = sidebarDestinations();
  const primaryRows = destinations.filter(item => sidebarSectionFor(item.id, item.nav === "quiet") === "workspace");
  const planningRows = destinations.filter(item => sidebarSectionFor(item.id, item.nav === "quiet") === "planning");
  const exploreRows = destinations.filter(item => sidebarSectionFor(item.id, item.nav === "quiet") === "explore");

  const renderRow = (item: (typeof destinations)[number]) => (
    <Link
      key={item.id}
      // No --quiet-lead here. That class drew the unlabelled step that used to
      // separate Explore from Navigation; the heading carries that meaning now,
      // and keeping both would read as a gap inside a titled group.
      className={`sidebar-folder-row focus-ring${item.nav === "quiet" ? " sidebar-folder-row--quiet" : ""}`}
      href={`/?mode=${item.id}`}
      title={`${item.title} — ${item.description}${item.kbd ? ` (${platformizeHint(item.kbd, keys)})` : ""}`}
    >
      <Icon
        name={item.iconName}
        width={CAVE_ICON_SIZE.sidePanelNav}
        height={CAVE_ICON_SIZE.sidePanelNav}
        className="sidebar-folder-icon"
        aria-hidden
      />
      <span className="sidebar-folder-label">{item.title}</span>
    </Link>
  );

  return (
    <nav className="sidebar-minimal" aria-label="Primary">
      {/* New chat leads this rail exactly as it leads the workspace rail
          (SidebarRailHeader). Its absence was the one thing that made
          Settings, Dashboard and Analytics read as a different sidebar rather
          than the same one on a different route (cave-10kr8).

          It is a client link, not a button: these are standalone Next routes with
          no workspace mounted to hand a compose to, so it navigates by the
          same `/?mode=chat` deep link the other standalone surfaces already
          use (familiar-growth-report, familiar-studio-context). It sits in
          the same .rail-header box with the same ⌘N hint as SidebarRailHeader:
          outside that box it rode higher than the workspace control and
          touched the Workspace heading (#6724). */}
      <div className="rail-header">
        <div className="rail-header__actions">
          <Link
            className="rail-header__new focus-ring"
            href="/?mode=chat"
            title={platformizeHint("New chat (⌘N)", keys)}>
            <Icon
              name="ph:note-pencil"
              className="rail-header__new-icon"
              width={CAVE_ICON_SIZE.sidePanelAction}
              height={CAVE_ICON_SIZE.sidePanelAction}
              aria-hidden
            />
            <span className="rail-header__new-label">New chat</span>
            <kbd className="rail-header__new-kbd">{platformizeHint("⌘N", keys)}</kbd>
          </Link>
        </div>
      </div>
      <div className="sidebar-nav-scroll" ref={navScrollRef}>
        <SidebarSection id="navigation" label="Workspace">
          {primaryRows.map(renderRow)}
        </SidebarSection>
        <SidebarSection id="planning" label="Planning">
          {planningRows.map(renderRow)}
        </SidebarSection>
        <SidebarSection
          id="explore"
          label="Explore"
          hideWhenEmpty
          isEmpty={exploreRows.length === 0}
        >
          {exploreRows.map(renderRow)}
        </SidebarSection>
        {/* No Rooms section: role surfaces are registered by the workspace and
            there are none to list on a standalone route. SidebarSection's
            hideWhenEmpty is the same reason a heading over nothing is worse
            than no heading. */}
      </div>
      <SidebarFooter
        onOpenSettings={() => router.push("/settings")}
        activeDestination={activeFooterDestination(pathname)}
      />
    </nav>
  );
}

/**
 * Standalone destinations use the exact workspace Shell rather than carrying
 * a parallel approximation of its rail, title bar, inset panel, and mobile
 * behavior. Route pages keep owning their content; this component owns the
 * universal application frame around it.
 */
export function AnalyticsPageShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const shellRef = useRef<ShellHandle>(null);
  const title = destinationTitle(pathname);
  // The same familiar column as the workspace, over the same stored selection:
  // choosing here is choosing for the whole app.
  const roster = useFamiliarRoster();
  const familiars = useResolvedFamiliars(roster.familiars);
  const scope = useGlobalFamiliarScope();
  const selectedIds = useMemo(() => new Set(scope ?? []), [scope]);

  return (
    <Shell
      ref={shellRef}
      familiarColumn={
        <FamiliarColumn familiars={familiars} selectedIds={selectedIds} onSelect={selectGlobalFamiliar} />
      }
      nav={<DestinationSidebar pathname={pathname} />}
      detail={children}
      navPolicy={destinationNavPolicy(pathname)}
      mobileTabs={
        <MobileBottomTabs
          mode=""
          onSelect={(mode) => router.push(`/?mode=${mode}`)}
        />
      }
      topBar={({ navDrawerOpen }) => (
        <header className="top-bar destination-shell__mobile-bar">
          <div className="top-bar__lead">
            <button
              type="button"
              className="top-bar__mobile-toggle focus-ring"
              onClick={() => shellRef.current?.toggleNav()}
              aria-label={navDrawerOpen ? "Close navigation" : "Open navigation"}
              aria-expanded={navDrawerOpen}
              aria-controls="nav"
              title={navDrawerOpen ? "Close navigation" : "Open navigation"}
            >
              <Icon
                name={navDrawerOpen ? "ph:sidebar-simple-fill" : "ph:sidebar-simple"}
                width={CAVE_ICON_SIZE.headerToggle}
                height={CAVE_ICON_SIZE.headerToggle}
                aria-hidden
              />
            </button>
          </div>
          <strong className="destination-shell__mobile-title">{title}</strong>
          <div className="top-bar__actions" aria-hidden />
        </header>
      )}
    />
  );
}
