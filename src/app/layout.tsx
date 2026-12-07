import { FirstFamiliarAccess } from "@/components/first-familiar-access";
import type { Metadata, Viewport } from "next";
import { THEME_META } from "@/lib/theme-palettes";
import { fontFamilyStyle, fontVariables } from "./fonts";
import "@/app/globals.css";
import { LinkedStyleRefresh } from "./linked-style-refresh";
import "@opencoven/ui/coven.css";
import { DocumentBootScripts } from "@/components/document-boot-scripts";
import { SidecarAuthBridge } from "@/components/security/sidecar-auth-bridge";
import { SidecarAuthMonitor } from "@/components/security/sidecar-auth-monitor";
import { ScreenMagnificationController } from "@/components/screen-magnification-controller";
import { ReadingSizeController } from "@/components/reading-size-controller";
import { ReadingLeadingController } from "@/components/reading-leading-controller";
import { ReadingTrackingController } from "@/components/reading-tracking-controller";
import { ReadingAlignController } from "@/components/reading-align-controller";
import { ReadingWidthController } from "@/components/reading-width-controller";
import { ReadingWeightController } from "@/components/reading-weight-controller";
import { ReadingHyphensController } from "@/components/reading-hyphens-controller";
import { SplashCursorController } from "@/components/splash-cursor-controller";
import { CornerRadiusController } from "@/components/corner-radius-controller";
import { RemoteThemeController } from "@/components/remote-theme-controller";
import { TauriTitlebarMarker } from "@/components/tauri-titlebar-marker";
import { TauriWindowsTheme } from "@/components/tauri-windows-theme";
import { CaveIcons } from "@/components/ui/coven-icons";
import { ThemeScript } from "@/components/theme-script";
import { ShellBannersProvider } from "@/lib/shell-banners";
import { LiveRegionProvider } from "@/components/ui/live-region";
import { ConfirmProvider } from "@/components/ui/confirm-dialog";
import { PwaRegister } from "@/components/pwa-register";
import { FileEditDraftGuard } from "@/components/file-edit-draft-guard";
import { DevCacheResetScript } from "@/components/dev-cache-reset-script";
import { DevShellRecovery } from "@/components/dev-shell-recovery";
import { WebVitalsReporter } from "@/components/perf/web-vitals-reporter";
import { PerfOverlay } from "@/components/perf/perf-overlay";
import { PreferencesBootstrapController } from "@/components/preferences-bootstrap-controller";
import { DaemonReleaseAlignmentTrigger } from "@/components/update-available";
import { createDefaultPreferences } from "@/lib/preferences-schema";
import { SettingsSaveToast } from "@/components/ui/settings-save-toast";

export const metadata: Metadata = {
  title: "CovenCave",
  description: "Coven desktop cave for familiars, memory, and tools.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "CovenCave",
    statusBarStyle: "black-translucent",
  },
  icons: {
    apple: [
      { url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
    icon: [
      { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: THEME_META.coven.bgDark },
    { media: "(prefers-color-scheme: light)", color: THEME_META.coven.bgLight },
  ],
};

export const dynamic = "force-dynamic";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // First shell delivery must never enter the reconciled preference store. The
  // uninitialized snapshot is paint-only: ThemeScript may combine it with this
  // origin's compatibility cache, while PreferencesBootstrapController fetches
  // the canonical snapshot after the shell has mounted.
  const preferences = createDefaultPreferences(false);
  return (
    <html
      lang="en"
      className={`${fontVariables} h-full antialiased`}
      // Each --font-* var with every vendored subset's family (fonts.ts).
      style={fontFamilyStyle}
      // ThemeScript sets data-theme/data-mode on <html> before hydration, so the
      // server markup intentionally differs from the post-script client markup.
      // Suppress the resulting attribute hydration mismatch (the next-themes pattern).
      suppressHydrationWarning
    >
      <head>
        <DocumentBootScripts>
          <ThemeScript preferences={preferences} authoritative={false} />
          <DevCacheResetScript />
          <SidecarAuthBridge />
        </DocumentBootScripts>
      </head>
      <body className="h-full flex flex-col">
        {process.env.NODE_ENV === "development" && process.env.COVEN_UI_PREVIEW === "1" && (
          <LinkedStyleRefresh />
        )}
        <DevShellRecovery />
        <CaveIcons>
        <ShellBannersProvider>
          <DaemonReleaseAlignmentTrigger />
          <LiveRegionProvider>
            <ConfirmProvider>
            <PreferencesBootstrapController />
            <SidecarAuthMonitor />
            <ScreenMagnificationController />
            <ReadingSizeController />
            <ReadingLeadingController />
            <ReadingTrackingController />
            <ReadingAlignController />
            <ReadingWidthController />
            <ReadingWeightController />
            <ReadingHyphensController />
            <CornerRadiusController />
            <SplashCursorController />
            <RemoteThemeController />
            <TauriTitlebarMarker />
            <TauriWindowsTheme />
            <PwaRegister />
            <FileEditDraftGuard />
            <WebVitalsReporter />
            <PerfOverlay />
            <FirstFamiliarAccess>{children}</FirstFamiliarAccess>
            <SettingsSaveToast />
            </ConfirmProvider>
          </LiveRegionProvider>
        </ShellBannersProvider>
        </CaveIcons>
      </body>
    </html>
  );
}
