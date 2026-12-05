import { describe, expect, it, vi } from "vitest";
import { createGitHubDeviceLogin } from "./github-device-login";

function fixture() {
  const request = vi.fn<typeof fetch>();
  const save = vi.fn();
  let clock = 0;
  const flow = createGitHubDeviceLogin({ request, save, now: () => clock });
  request.mockResolvedValueOnce(Response.json({ device_code: "private-device", user_code: "ABCD-EFGH", verification_uri: "https://github.com/login/device", expires_in: 900, interval: 5 }));
  return { request, save, flow, tick: (ms: number) => { clock += ms; } };
}
describe("GitHub device authorization", () => {
  it("keeps credentials on the server and observes GitHub's polling interval", async () => {
    const { request, save, flow, tick } = fixture();
    const start = await flow.start("client");
    expect(start.userCode).toBe("ABCD-EFGH");
    expect(JSON.stringify(start)).not.toContain("private-device");
    await expect(flow.poll("unrelated")).rejects.toThrow();
    await flow.poll(start.id);
    expect(request).toHaveBeenCalledTimes(1);
    tick(5000);
    request.mockResolvedValueOnce(Response.json({ error: "slow_down", interval: 12 }));
    expect(await flow.poll(start.id)).toEqual({ status: "pending", delay: 12 });
    tick(12000);
    const issuedToken = crypto.randomUUID();
    request.mockResolvedValueOnce(Response.json({ access_token: issuedToken })).mockResolvedValueOnce(Response.json({login:"octocat"}));
    expect(await flow.poll(start.id)).toEqual({ status: "connected", login: "octocat" });
    expect(save).toHaveBeenCalledExactlyOnceWith(issuedToken, "octocat");
    await expect(flow.poll(start.id)).rejects.toThrow();
  });
  it.each(["", "<html>Unavailable</html>", "null"])("handles unreadable device replies without saving a credential", async body => {
    const { request, save, flow, tick } = fixture();
    const start = await flow.start("client");
    tick(6000);
    request.mockResolvedValueOnce(new Response(body, { status: 502 }));
    await expect(flow.poll(start.id)).rejects.toThrow("incomplete sign-in response");
    expect(save).not.toHaveBeenCalled();
  });
  it("retains the existing credential when cancelled during exchange", async () => {
    const { request, save, flow, tick } = fixture();
    const start = await flow.start("client");
    tick(6000);
    let resolve!: (r: Response) => void;
    request.mockImplementationOnce(() => new Promise(r => { resolve = r; })).mockResolvedValueOnce(Response.json({ login: "alice" }));
    const pending = flow.poll(start.id);
    flow.cancel(start.id);
    resolve(Response.json({ access_token: "unused" }));
    await expect(pending).rejects.toThrow();
    expect(save).not.toHaveBeenCalled();
  });
  it("handles denial, expiration, and missing app configuration", async () => {
    const { request, flow, tick, save } = fixture();
    await expect(flow.start("")).rejects.toThrow("CAVE_GITHUB_OAUTH_CLIENT_ID");
    const start = await flow.start("client");
    tick(6000);
    request.mockResolvedValueOnce(Response.json({ error: "access_denied" }));
    await expect(flow.poll(start.id)).rejects.toThrow("declined");
    const other = fixture();
    const expired = await other.flow.start("client");
    other.tick(900000);
    await expect(other.flow.poll(expired.id)).rejects.toThrow();
    expect(other.request).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
  });
});
