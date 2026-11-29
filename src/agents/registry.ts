import { AVAILABLE_PROVIDERS, supportsChat, type Provider } from "../providers/catalog";
import { createClaudeAdapter } from "./claude";
import { createCodexAdapter } from "./codex";
import { createGrokAdapter } from "./grok";
import { createOpenCodeAdapter } from "./opencode";
import type { AgentStreamAdapter } from "./contract";

export function adapterForProvider(provider: Provider): AgentStreamAdapter | null {
  const stream = provider.stream;
  if (!stream) return null;
  switch (stream.dialect) {
    case "claude":
      return createClaudeAdapter(provider, stream);
    case "codex":
      return createCodexAdapter(provider, stream);
    case "grok":
      return createGrokAdapter(provider, stream);
    case "opencode":
      return createOpenCodeAdapter(provider, stream);
    default:
      return null;
  }
}

export function adapterFor(providerId: string): AgentStreamAdapter | null {
  const provider = AVAILABLE_PROVIDERS.find(
    (candidate) => candidate.id === providerId,
  );
  return provider ? adapterForProvider(provider) : null;
}

export function chatProviderIds(): string[] {
  return AVAILABLE_PROVIDERS.filter(supportsChat).map(
    (provider) => provider.id,
  );
}

export function streamProviderIds(): string[] {
  return AVAILABLE_PROVIDERS.filter((provider) => provider.stream).map(
    (provider) => provider.id,
  );
}
