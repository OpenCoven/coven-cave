type OnboardingBootstrapStatusPayload = {
  complete?: boolean;
  needsSetup?: boolean;
  confirmed?: boolean;
};

export function shouldAutoOpenOnboardingBootstrap(
  payload: OnboardingBootstrapStatusPayload,
): boolean {
  if (payload.complete) return false;
  return payload.confirmed === true || payload.needsSetup === true;
}
