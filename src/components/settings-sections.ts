// Settings section catalog — the navigable sections plus the metadata the
// per-section overview header renders (accent, one-line description, and a short
// "what's in here" highlight strip). Kept in its own module so the shell nav and
// the SettingsOverview header share one source of truth.
//
export type Section =
  | "profile"
  | "general"
  | "voice"
  | "local-models"
  | "daemon"
  | "mobile"
  | "client-access"
  | "appearance"
  | "about";

export type SectionMeta = { id: Section; label: string; icon: string; description: string; accent: string };

export type SettingsIndexEntry = {
  section: Section;
  group?: string;
  keywords: string;
};

export const SECTIONS: SectionMeta[] = [
  { id: "profile", label: "Profile", icon: "ph:user-circle", description: "Your name, image, and details familiars know you by.", accent: "#f0c987" },
  { id: "general", label: "General", icon: "ph:sliders-horizontal", description: "Workspace, backups, and app-wide defaults.", accent: "#9386d0" },
  { id: "voice", label: "Voice", icon: "ph:waveform", description: "Providers, voices, local speech, and defaults for new familiars.", accent: "var(--accent-presence)" },
  { id: "local-models", label: "Local models", icon: "ph:hard-drives", description: "Ollama and LM Studio servers for Codex local mode.", accent: "#9ccf5c" },
  { id: "daemon", label: "Daemon", icon: "ph:terminal-window", description: "Local runtime status and process controls.", accent: "#69d6a6" },
  { id: "mobile", label: "Phone", icon: "ph:device-mobile", description: "Native iOS handoff over your Tailscale network.", accent: "#73d9d0" },
  { id: "client-access", label: "Client access", icon: "ph:key", description: "Approve app requests and revoke issued client credentials.", accent: "#f5b56b" },
  { id: "appearance", label: "Appearance", icon: "ph:paint-brush", description: "Theme, typography, and reading controls.", accent: "#ff9fb5" },
  { id: "about", label: "About", icon: "ph:info", description: "Version, updates, and project links.", accent: "#b8d8ff" },
];

export const SECTION_HIGHLIGHTS: Record<Section, string[]> = {
  profile: ["Identity & pronouns", "Context & personality", "Portrait & links"],
  general: ["Workspace path", "Installed capabilities", "Encrypted backup"],
  voice: ["Provider readiness", "Voices & models", "New familiar defaults"],
  "local-models": ["Server status", "Addresses", "Tool-capable models"],
  daemon: ["Runtime health", "Local/hub routing", "Socket & version"],
  mobile: ["Mobile mode", "Tailscale handoff", "Native iOS guide"],
  "client-access": ["Pending requests", "Scoped credentials", "Revocation history"],
  appearance: ["Theme & colors", "Typography", "Reading comfort"],
  about: ["App version", "Tool updates", "Project links"],
};

export const SETTINGS_INDEX: SettingsIndexEntry[] = [
  // One entry per destination, never one per control: `section` + `group` is the
  // full address `open-setting` can navigate to, and both the palette and the
  // settings search key their rows off exactly that pair. Identity was split
  // across two entries (name/pronouns, avatar) so a query matching both rendered
  // duplicate React keys and two rows opening the same panel (cave-x7v6b).
  { section: "profile", group: "Identity", keywords: "profile name display pronouns identity operator user you avatar image photo picture upload face" },
  { section: "profile", group: "Context", keywords: "bio about timezone time zone familiar draft" },
  { section: "profile", group: "Personality", keywords: "personality mbti type axes tone familiar" },
  { section: "profile", group: "Links", keywords: "links github socials url website portfolio" },
  { section: "general", group: "Workspace", keywords: "workspace directory root folder project path" },
  { section: "general", group: "Chat", keywords: "chat stop phrases cancel halt abort interrupt running task quick chat global shortcut hotkey keyboard" },
  { section: "general", group: "Progression", keywords: "celebrations milestones renown streak toast flourish gamification quiet dial down" },
  { section: "general", group: "Reviews", keywords: "reviews pull requests own my self-review github launcher" },
  { section: "general", group: "Setup", keywords: "setup first run onboarding local components node npm coven cli defaults local service resume retry" },
  { section: "general", group: "Installed capabilities", keywords: "installed capabilities marketplace skills tools connectors plugins health compatibility uninstall permissions" },
  { section: "general", group: "Backup", keywords: "backup export restore encrypted passphrase archive vault recovery" },
  { section: "voice", group: "Default for new familiars", keywords: "voice provider model default new familiar tts speech" },
  { section: "voice", group: "ElevenLabs", keywords: "elevenlabs key vault saved voices tts models cloud" },
  { section: "voice", group: "OpenAI Realtime", keywords: "openai realtime key vault voices preview cloud" },
  { section: "voice", group: "Local speech", keywords: "local speech piper kokoro offline download model remove" },
  { section: "voice", group: "Familiar brain", keywords: "familiar brain true voice runtime keyless" },
  { section: "local-models", group: "Ollama", keywords: "local models ollama codex offline inference server address endpoint tools gguf" },
  { section: "local-models", group: "LM Studio", keywords: "local models lm studio lmstudio codex offline inference server address endpoint tools gguf" },
  { section: "local-models", group: "Network", keywords: "local models remote server other computer allow network prompts" },
  { section: "daemon", group: "Status", keywords: "daemon status running start stop restart hub server executor private network tailscale" },
  { section: "daemon", group: "Connection", keywords: "daemon hub server executor private network tailscale remote multihost multi host" },
  { section: "daemon", group: "Info", keywords: "daemon info version socket pid api" },
  { section: "mobile", group: "Pair", keywords: "phone mobile connect qr pair tailscale" },
  { section: "mobile", group: "Why there’s no password", keywords: "password security auth login" },
  { section: "mobile", group: "Get the app", keywords: "app download ios testflight install" },
  { section: "client-access", group: "Pending requests", keywords: "client access pairing approve deny pending app installation scopes expiry" },
  { section: "client-access", group: "Issued credentials", keywords: "client access credential revoke revoked active scopes last used reason" },
  { section: "appearance", group: "Mode", keywords: "mode dark light system appearance scheme" },
  { section: "appearance", group: "Theme", keywords: "theme color palette swatch preset" },
  { section: "appearance", group: "Theme tokens", keywords: "theme tokens colors hex custom customize picker swatch background accent border" },
  { section: "appearance", group: "Import from tweakcn", keywords: "import tweakcn css variables theme" },
  { section: "appearance", group: "Backdrop", keywords: "background backdrop gradient waves letter glitch image intensity" },
  { section: "appearance", group: "Pointer", keywords: "splash cursor pointer trail effects motion" },
  { section: "appearance", group: "Corners", keywords: "corners radius rounded sharp square" },
  { section: "appearance", group: "Typography", keywords: "typography font pair typeface interface code terminal text size scale" },
  { section: "appearance", group: "Reading text", keywords: "font typeface family size reading text density relative time chat" },
  { section: "appearance", group: "Date & time", keywords: "date time clock format relative density timestamps" },
  { section: "about", group: "CovenCave", keywords: "about version covencave build" },
  { section: "about", group: "OpenCoven tools", keywords: "tools update cli opencoven" },
  { section: "about", group: "Links", keywords: "links docs help github support" },
];

export function getSectionMeta(section: Section): SectionMeta {
  return SECTIONS.find((s) => s.id === section) ?? SECTIONS[0];
}

export function settingsSectionLabel(section: Section): string {
  return getSectionMeta(section).label;
}
