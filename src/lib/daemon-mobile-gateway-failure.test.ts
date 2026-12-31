import assert from "node:assert/strict";
import test from "node:test";
import { mobileGatewayFailureFromStderr } from "./daemon-mobile-gateway-failure.ts";

test("each startup error names its own recovery", () => {
  assert.equal(mobileGatewayFailureFromStderr("starting\nError: mobile gateway initialization failed; check mobile/gateway.json\ncaused by: x"), "mobile_gateway_failed");
  assert.equal(mobileGatewayFailureFromStderr("Error: invalid mobile gateway configuration; check mobile/gateway.json"), "mobile_gateway_configuration");
});

test("the same words inside another line are not a gateway failure", () => {
  assert.equal(mobileGatewayFailureFromStderr("log: Error: mobile gateway initialization failed; check mobile/gateway.json"), undefined);
  assert.equal(mobileGatewayFailureFromStderr("Error: something else"), undefined);
  assert.equal(mobileGatewayFailureFromStderr(""), undefined);
});
