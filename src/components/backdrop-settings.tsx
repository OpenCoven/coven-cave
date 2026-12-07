"use client";

import { RangeInput } from "@opencoven/ui/components/ui/range-input";
import { FilePickerButton } from "@opencoven/ui/components/file-picker-button";

import { Switch } from "@opencoven/ui/components/ui/switch";
import "@/styles/empty-workspace.css";
import "@/styles/backdrop-preview.css";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useAnnouncer } from "@/components/ui/live-region";
import { Segmented } from "@/components/ui/settings-controls";
import { readAppPreferences } from "@/lib/app-preferences";
import {
  prepareBackdropImage,
  readBackdropImage,
  useBackdropPrefs,
  useBackdropImageRevision,
  writeBackdropImage,
  writeBackdropPrefs,
} from "@/lib/cave-backdrop";
import { BACKDROP_STYLES, type CaveBackdropStyle } from "@/lib/preferences-schema";
import { useArmedConfirm } from "@/lib/use-armed-confirm";
import { showSettingsSavedAfterPreferencesFlush } from "@/lib/settings-save-feedback";

const ScenicBackdrop = lazy(() => import("./ui/scenic-backdrop"));

const STYLE_LABELS: Record<CaveBackdropStyle, string> = { off: "Default", image: "Image", waves: "Gradient Waves", "letter-glitch": "Letter Glitch" };
const STYLE_TITLES: Record<CaveBackdropStyle, string> = {
  off: "A quiet, static background in your theme colors",
  image: "A picture you choose shows behind Home and Chat",
  "letter-glitch": "A field of letters that flicker in your theme accent",
  waves: "Rolling waves in your theme colors",
};

/**
 * Settings → Appearance → Backdrop: pick an image that shows behind Home and
 * Chat, tune how much of it shows through, and let the app's accent take on
 * the image's dominant color ("match the vibe"). The heavy lifting lives in
 * cave-backdrop.ts; this card is pure controls + preview.
 */
export function BackdropSettings() {
  const prefs = useBackdropPrefs();
  const imageRevision = useBackdropImageRevision();
  const { announce } = useAnnouncer();
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Clearing discards the stored image with no undo — two-step (cave-5lsj).
  const clearConfirm = useArmedConfirm();
  const intensityDirtyRef = useRef(false);

  useEffect(() => {
    if (prefs.style !== "image") return;
    let cancelled = false;
    let url: string | null = null;
    setPreviewUrl(null);
    void readBackdropImage().then(blob => {
      if (cancelled || !blob) return;
      url = URL.createObjectURL(blob);
      setPreviewUrl(url);
    }).catch(() => {
      if (!cancelled) announce("Could not load the backdrop image preview.", "assertive");
    });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [prefs.style, imageRevision, announce]);

  async function pickImage(file: File) {
    setBusy(true);
    try {
      const { blob, accentSeed } = await prepareBackdropImage(file);
      await writeBackdropImage(blob);
      writeBackdropPrefs({ enabled: true, accentSeed });
      announce(
        accentSeed
          ? "Backdrop set — accent matched to the image."
          : "Backdrop set. The image has no dominant color, so the theme accent stays.",
      );
      void showSettingsSavedAfterPreferencesFlush();
    } catch (err) {
      // createImageBitmap rejects when the engine can't decode the format —
      // most commonly HEIC photos outside the desktop app. Name the fix
      // instead of surfacing the engine's opaque decode error.
      const heicLike = /\.hei[cf]$/i.test(file.name) || /image\/hei[cf]/i.test(file.type);
      announce(
        heicLike
          ? "Couldn't decode that HEIC photo here. It works in the desktop app — elsewhere, convert it to JPEG first."
          : err instanceof Error && err.message
            ? err.message
            : "Could not read that image.",
        "assertive",
      );
    } finally {
      setBusy(false);
    }
  }

  async function clearBackdrop() {
    setBusy(true);
    try {
      await writeBackdropImage(null);
      writeBackdropPrefs({ enabled: false, accentSeed: null });
      announce("Backdrop cleared.");
      void showSettingsSavedAfterPreferencesFlush("Backdrop cleared.");
    } finally {
      setBusy(false);
    }
  }

  function setStyle(style: CaveBackdropStyle) {
    if (style === "off") {
      // Explicit off (cave-kbh1): non-destructive — the stored image and
      // accent seed survive, so switching back to Image restores the previous look.
      if (prefs.style === "off" && !prefs.enabled) return;
      writeBackdropPrefs({ style, enabled: false });
      announce("Backdrop off.");
      void showSettingsSavedAfterPreferencesFlush();
      return;
    }
    if (style !== "image") {
      // No early return on prefs.style: re-clicking the active segment
      // re-asserts enablement, healing a stomped enabled:false (e.g. a
      // clear-in-flight that finished after a switch to an animation).
      if (prefs.style === style && prefs.enabled) return;
      writeBackdropPrefs({ style, enabled: true });
      announce(`Backdrop set to ${STYLE_LABELS[style]}.`);
      void showSettingsSavedAfterPreferencesFlush();
      return;
    }
    // Store truth, not the async-hydrating thumbnail: previewUrl can lag the
    // stored image (cold cache) and would wrongly disable a present backdrop.
    const imagePresent = readAppPreferences().appearance.backdrop.image.present;
    if (prefs.style === "image" && prefs.enabled === imagePresent) return;
    writeBackdropPrefs({ style, enabled: imagePresent });
    announce(
      imagePresent
        ? "Backdrop set to your image."
        : "Backdrop style set to Image — choose an image to turn it on.",
    );
    void showSettingsSavedAfterPreferencesFlush();
  }

  function confirmIntensitySave() {
    if (!intensityDirtyRef.current) return;
    intensityDirtyRef.current = false;
    void showSettingsSavedAfterPreferencesFlush();
  }

  return (
    <div className="flex flex-col gap-3 px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="text-[length:var(--text-base)] font-medium text-[var(--text-primary)]">Backdrop</p>
          <p className="text-[length:var(--text-xs)] leading-relaxed text-[var(--text-muted)]">
            Choose a background for your conversations.
          </p>
        </div>
        <Segmented
          ariaLabel="Backdrop style"
          options={BACKDROP_STYLES}
          value={prefs.style}
          onChange={setStyle}
          getLabel={(option) => STYLE_LABELS[option]}
          getTitle={(option) => STYLE_TITLES[option]}
        />
      </div>

      <div role="img" aria-label={`${STYLE_LABELS[prefs.style]} backdrop preview`} className="cave-backdrop-preview" data-style={prefs.style}>
        <div aria-hidden="true" className="cave-backdrop-preview__visual" style={{ opacity: prefs.intensity / 100 }}>
          {prefs.style === "image" && previewUrl && <img src={previewUrl} alt="" />}
          {prefs.style !== "image" && prefs.style !== "off" && (
            <Suspense fallback={null}><ScenicBackdrop scene={prefs.style} /></Suspense>
          )}
        </div>
        {prefs.style === "image" && !previewUrl && <span>Choose an image to preview it here.</span>}
      </div>

      {prefs.style === "image" ? (
        <div className="flex flex-wrap items-center gap-3">
          <FilePickerButton
            density="compact"
            disabled={busy}
            accept="image/png,image/jpeg,image/webp,image/avif,image/heic,image/heif"
            aria-label={previewUrl ? "Replace backdrop image" : "Choose backdrop image"}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              if (file) void pickImage(file);
              event.currentTarget.value = "";
            }}
          >
            {busy ? "Reading…" : previewUrl ? "Replace image" : "Choose image"}
          </FilePickerButton>
          <p className="min-w-0 flex-1 text-[length:var(--text-xs)] leading-relaxed text-[var(--text-muted)]">
            The accent tints to the image’s dominant color, kept readable against your theme.
          </p>
          <div className="flex items-center gap-2">
            {previewUrl ? (
              <Button
                size="xs"
                variant="ghost"
                leadingIcon="ph:x"
                onClick={() => clearConfirm.trigger(() => void clearBackdrop())}
                disabled={busy}
              >
                {clearConfirm.armed ? "Really clear?" : "Clear"}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {prefs.enabled ? (
        <div className="flex flex-col gap-3 border-l border-[var(--border-hairline)] pl-3">
          <label className="flex items-center gap-3 text-[length:var(--text-sm)] text-[var(--text-secondary)]">
            <span className="w-16 shrink-0">Intensity</span>
            <RangeInput
              min={10}
              max={80}
              value={prefs.intensity}
              onChange={(e) => {
                intensityDirtyRef.current = true;
                writeBackdropPrefs({ intensity: Number(e.target.value) });
              }}
              onPointerUp={confirmIntensitySave}
              onPointerCancel={confirmIntensitySave}
              onKeyUp={confirmIntensitySave}
              onBlur={confirmIntensitySave}
              className="flex-1"
              aria-label="Backdrop intensity"
            />
            <span className="w-8 text-right font-mono text-[length:var(--text-xs)] text-[var(--text-muted)]">
              {prefs.intensity}
            </span>
          </label>
          {prefs.style === "image" ? (
            <label className="flex items-center justify-between gap-3 text-[length:var(--text-sm)] text-[var(--text-secondary)]">
              <span>Match accent to the image</span>
              <Switch
                checked={prefs.matchAccent}
                aria-label="Match accent to the image"
                onCheckedChange={() => {
                  writeBackdropPrefs({ matchAccent: !prefs.matchAccent });
                  void showSettingsSavedAfterPreferencesFlush();
                }}
              >
                {prefs.matchAccent ? "On" : "Off"}
              </Switch>
            </label>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
