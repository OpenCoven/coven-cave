import { randomUUID } from "node:crypto";
import { saveGitHubConnection } from "./save-github-connection";

const verificationUrl = "https://github.com/login/device";
const scopes = "repo read:org read:user";
type Flow = { id: string; client: string; code: string; expires: number; delay: number; next: number; polling: boolean };
type Dependencies = { request: typeof fetch; save: (token: string, login: string) => void; now: () => number };

export function createGitHubDeviceLogin({ request = fetch, save = (token, login) => saveGitHubConnection(token, login, true), now = Date.now }: Partial<Dependencies> = {}) {
  let active: Flow | null = null;
  let starting = false;
  async function post(url: string, fields: Record<string, string>) {
    const res = await request(url, { method: "POST", headers: { Accept: "application/json" }, body: new URLSearchParams(fields), redirect: "error", cache: "no-store", signal: AbortSignal.timeout(12_000) });
    const data = await res.json().catch(() => null);
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("GitHub returned an incomplete sign-in response. Try again.");
    }
    if (!res.ok && !data?.error) throw new Error("GitHub is unavailable. Try signing in again.");
    return data;
  }
  return {
    async start(client: string) {
      if (!client) throw new Error("Configure CAVE_GITHUB_OAUTH_CLIENT_ID with the public client ID of your GitHub OAuth app and enable Device Flow.");
      if (starting) throw new Error("GitHub sign-in is starting. Try again in a moment.");
      starting = true;
      try {
        const data = await post("https://github.com/login/device/code", { client_id: client, scope: scopes });
        if (data.verification_uri !== verificationUrl || typeof data.device_code !== "string" || !data.device_code || typeof data.user_code !== "string" || !data.user_code || !Number.isFinite(data.expires_in) || data.expires_in <= 0) {
          throw new Error("GitHub could not start sign-in. Check the app client ID and enable Device Flow.");
        }
        const delay = Math.max(5, Number(data.interval) || 5);
        const expires = now() + Math.min(data.expires_in, 900) * 1000;
        active = { id: randomUUID(), client, code: data.device_code, expires, delay, next: now() + delay * 1000, polling: false };
        return { id: active.id, userCode: data.user_code as string, delay, expires };
      } finally { starting = false; }
    },
    cancel(id: string) { if (active?.id === id) active = null; },
    async poll(id: string) {
      const flow = active;
      if (!flow || flow.id !== id || flow.expires <= now()) throw new Error("This sign-in has ended. Start a new one.");
      const wait = () => ({ status: "pending" as const, delay: Math.max(flow.delay, Math.ceil((flow.next - now()) / 1000)) });
      if (flow.polling || flow.next > now()) return wait();
      flow.polling = true;
      flow.next = now() + flow.delay * 1000;
      try {
        const data = await post("https://github.com/login/oauth/access_token", { client_id: flow.client, device_code: flow.code, grant_type: "urn:ietf:params:oauth:grant-type:device_code" });
        if (data.error === "slow_down") flow.delay = Math.max(flow.delay + 5, Number(data.interval) || 0);
        if (data.error === "slow_down" || data.error === "authorization_pending") {
          flow.next = now() + flow.delay * 1000;
          return wait();
        }
        if (data.error === "access_denied") throw new Error("GitHub sign-in was declined.");
        if (data.error || typeof data.access_token !== "string" || !data.access_token) throw new Error("GitHub authorization ended. Start a new sign-in.");
        const res = await request("https://api.github.com/user", { headers: { Authorization: `Bearer ${data.access_token}`, Accept: "application/vnd.github+json" }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000) });
        if (!res.ok) throw new Error("Could not confirm your GitHub account. Sign in again.");
        const login = (await res.json().catch(() => null))?.login;
        if (typeof login !== "string" || !/^[a-z\d-]{1,39}$/i.test(login)) throw new Error("Could not confirm your GitHub account.");
        if (active !== flow || now() >= flow.expires) throw new Error("This sign-in has ended.");
        try {
          save(data.access_token, login);
        } catch {
          throw new Error("Cave could not save the GitHub connection in its local vault. Check the vault and try again.");
        }
        active = null;
        return { status: "connected" as const, login };
      } catch (error) {
        if (active === flow) active = null;
        throw error;
      } finally { flow.polling = false; }
    },
  };
}

const singleton = globalThis as typeof globalThis & { caveGitHubDeviceLogin?: ReturnType<typeof createGitHubDeviceLogin> };
export const githubDeviceLogin = singleton.caveGitHubDeviceLogin ??= createGitHubDeviceLogin();
