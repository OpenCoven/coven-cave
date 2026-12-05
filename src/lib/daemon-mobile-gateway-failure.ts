export const MOBILE_GATEWAY_RECOVERY = {
  mobile_gateway_failed: "The mobile gateway could not start. If it uses Tailscale, reconnect Tailscale on this computer and retry setup. If it still fails, check the configured gateway address, port availability, and file permissions.",
  mobile_gateway_configuration: "Check the mobile gateway configuration. Use a private bind address with a nonzero port and a matching HTTPS endpoint, then retry setup.",
} as const;

export type MobileGatewayFailure = keyof typeof MOBILE_GATEWAY_RECOVERY;

/** Match the CLI's attempt-specific startup error, before its variable cause chain. */
export function mobileGatewayFailureFromStderr(stderr: string): MobileGatewayFailure | undefined {
  if (/^Error: mobile gateway initialization failed; check mobile\/gateway\.json/m.test(stderr)) {
    return "mobile_gateway_failed";
  }
  if (/^Error: invalid mobile gateway configuration; check mobile\/gateway\.json/m.test(stderr)) {
    return "mobile_gateway_configuration";
  }
}
