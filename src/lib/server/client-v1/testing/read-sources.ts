import type { ClientV1ReadSources } from "../read-sources.ts";

export function clientV1ReadSourcesFixture(overrides: Partial<ClientV1ReadSources>): ClientV1ReadSources {
  const unsupported = async (): Promise<never> => {
    throw new Error("unsupported read source for this route");
  };
  return {
    listFamiliars: unsupported,
    listProjects: unsupported,
    listConversations: unsupported,
    loadConversation: unsupported,
    loadFamiliarContract: unsupported,
    readFamiliarAnalytics: unsupported,
    ...overrides,
  };
}
