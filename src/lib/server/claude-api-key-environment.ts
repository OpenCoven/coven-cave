/** Apply the selected first-party credential only to the individual Coven child. */
export function claudeApiKeyEnvironment(source: NodeJS.ProcessEnv, key: string): NodeJS.ProcessEnv {
  const env = { ...source };
  for (const name of [
    "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_CUSTOM_HEADERS", "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY",
    "CLAUDE_CODE_USE_ANTHROPIC_AWS", "ANTHROPIC_PROFILE",
  ]) {
    delete env[name];
  }
  env.ANTHROPIC_BASE_URL = "https://api.anthropic.com";
  env.ANTHROPIC_API_KEY = key;
  return env;
}
