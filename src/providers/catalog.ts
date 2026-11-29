import type { HarnessLocations } from "../harness/locations";
import {
  RELEASE_MANIFEST,
  type ReleaseManifest,
} from "../release/manifest";

export type ChatAccessLevel = "plan" | "standard" | "full";
export type ChatSpeed = "default" | "fast";

export type ThinkingLevel = { id: string; label: string };

export type ProviderModel = {
  id: string;
  label: string;
  thinkingLevels?: readonly ThinkingLevel[];
};

export type ProviderSystemPrompt =
  | {
      via: "args";
      args: readonly string[];
      encode?: "toml-string";
    }
  | { via: "stdin-preamble" };

export type ProviderModelDiscovery = {
  args: readonly string[];
  format: "lines";
};

export type ProviderStream = {
  dialect: "claude" | "codex" | "grok" | "opencode";
  args: readonly string[];
  accessArgs: Record<ChatAccessLevel, readonly string[]>;
  resumeArgs?: readonly string[];
  modelArgs?: readonly string[];
  thinkingArgs?: readonly string[];
  thinkingLevels?: readonly ThinkingLevel[];
  speedArgs?: Partial<Record<ChatSpeed, readonly string[]>>;
  models?: readonly ProviderModel[];
  modelDiscovery?: ProviderModelDiscovery;
  systemPrompt?: ProviderSystemPrompt;
  input?: {
    dialect: "claude-control";
    args: readonly string[];
  };
};

export const DEFAULT_ACCESS_LEVEL: ChatAccessLevel = "standard";
export const DEFAULT_CHAT_SPEED: ChatSpeed = "default";

export const CHAT_SPEEDS: readonly {
  id: ChatSpeed;
  label: string;
  description: string;
}[] = [
  {
    id: "default",
    label: "Default",
    description: "Use Codex's normal service tier.",
  },
  {
    id: "fast",
    label: "Fast",
    description: "1.5x speed, increased usage.",
  },
];

export const ACCESS_LEVELS: readonly {
  id: ChatAccessLevel;
  label: string;
  description: string;
}[] = [
  {
    id: "plan",
    label: "Plan only",
    description: "Read the project and propose changes — touches nothing.",
  },
  {
    id: "standard",
    label: "Standard",
    description: "Read files, edit the project, and run commands.",
  },
  {
    id: "full",
    label: "Full access",
    description: "Skip all permission prompts. The agent acts without asking.",
  },
];

export type Provider = {
  id: string;
  name: string;
  bin: string;
  launch: string;
  login?: string;
  install: string;
  stream?: ProviderStream;
  chat?: { kind: "ollama" };
  harness?: HarnessLocations;
  remote?: { bin: string; launch: string };
};

const CODEX_LEVELS_THROUGH_MAX: readonly ThinkingLevel[] = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "xhigh", label: "XHigh" },
  { id: "max", label: "Max" },
];
const CODEX_LEVELS_THROUGH_ULTRA: readonly ThinkingLevel[] = [
  ...CODEX_LEVELS_THROUGH_MAX,
  { id: "ultra", label: "Ultra" },
];

export function thinkingLevelsFor(
  stream: ProviderStream | undefined,
  modelId: string | null,
): readonly ThinkingLevel[] {
  if (!stream?.thinkingArgs) return [];
  const model = modelId ? stream.models?.find((entry) => entry.id === modelId) : undefined;
  return model?.thinkingLevels ?? stream.thinkingLevels ?? [];
}

const CODEX_AGENTS_HARNESS: HarnessLocations = {
  instruction: {
    global: { base: "home", segments: [".codex", "AGENTS.md"] },
    project: { base: "projectRoot", segments: ["AGENTS.md"] },
  },
  skills: {
    global: [
      { base: "home", segments: [".agents", "skills"] },
      { base: "home", segments: [".codex", "skills"] },
    ],
    project: [{ base: "projectRoot", segments: [".agents", "skills"] }],
    install: {
      global: { base: "home", segments: [".agents", "skills"] },
      project: { base: "projectRoot", segments: [".agents", "skills"] },
    },
  },
  subagents: {
    global: { base: "home", segments: [".codex", "agents"] },
    project: { base: "projectRoot", segments: [".codex", "agents"] },
  },
  mcp: [
    {
      scope: "global",
      template: { base: "home", segments: [".codex", "config.toml"] },
      format: "toml",
      keyPath: "mcp_servers",
    },
  ],
};

const KODLOCAL_AGENTS_HARNESS: HarnessLocations = {
  instruction: CODEX_AGENTS_HARNESS.instruction,
  skills: CODEX_AGENTS_HARNESS.skills,
  mcp: CODEX_AGENTS_HARNESS.mcp,
};

export const PROVIDERS: Provider[] = [
  {
    id: "claude",
    name: "Claude Code",
    bin: "claude",
    launch: "claude",
    login: "claude auth login",
    install: "https://docs.anthropic.com/en/docs/claude-code",
    stream: {
      dialect: "claude",
      args: [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
      ],
      accessArgs: {
        plan: ["--permission-mode", "plan"],
        standard: [
          "--permission-mode",
          "acceptEdits",
          "--allowedTools",
          "Bash",
          "Read",
          "WebFetch",
          "WebSearch",
        ],
        full: ["--dangerously-skip-permissions"],
      },
      resumeArgs: ["--resume", "{session}"],
      modelArgs: ["--model", "{model}"],
      thinkingArgs: ["--effort", "{level}"],
      systemPrompt: { via: "args", args: ["--append-system-prompt={prompt}"] },
      thinkingLevels: [
        { id: "low", label: "Low" },
        { id: "medium", label: "Medium" },
        { id: "high", label: "High" },
        { id: "xhigh", label: "XHigh" },
        { id: "max", label: "Max" },
      ],
      models: [
        { id: "claude-fable-5", label: "Fable 5" },
        { id: "claude-opus-5", label: "Opus 5" },
        { id: "claude-sonnet-5", label: "Sonnet 5" },
        { id: "claude-haiku-4-5-20251001", label: "Haiku 4.5" },
      ],
      input: {
        dialect: "claude-control",
        args: [
          "--input-format",
          "stream-json",
          "--permission-prompt-tool",
          "stdio",
          "--replay-user-messages",
        ],
      },
    },
    harness: {
      instruction: {
        global: { base: "home", segments: [".claude", "CLAUDE.md"] },
        project: { base: "projectRoot", segments: ["CLAUDE.md"] },
      },
      skills: {
        global: [{ base: "home", segments: [".claude", "skills"] }],
        project: [{ base: "projectRoot", segments: [".claude", "skills"] }],
        install: {
          global: { base: "home", segments: [".claude", "skills"] },
          project: { base: "projectRoot", segments: [".claude", "skills"] },
        },
      },
      subagents: {
        global: { base: "home", segments: [".claude", "agents"] },
        project: { base: "projectRoot", segments: [".claude", "agents"] },
      },
      mcp: [
        {
          scope: "global",
          template: { base: "home", segments: [".claude.json"] },
          format: "json",
          keyPath: "mcpServers",
        },
        {
          scope: "project",
          template: { base: "projectRoot", segments: [".mcp.json"] },
          format: "json",
          keyPath: "mcpServers",
        },
      ],
    },
  },
  {
    id: "codex",
    name: "Codex",
    bin: "codex",
    launch: "codex",
    login: "codex login",
    install: "https://github.com/openai/codex",
    stream: {
      dialect: "codex",
      args: ["exec", "--json", "--skip-git-repo-check"],
      accessArgs: {
        plan: ["--sandbox", "read-only"],
        standard: ["--sandbox", "workspace-write"],
        full: ["--dangerously-bypass-approvals-and-sandbox"],
      },
      resumeArgs: ["resume", "{session}", "-"],
      modelArgs: ["--model", "{model}"],
      thinkingArgs: ["-c", "model_reasoning_effort={level}"],
      systemPrompt: {
        via: "args",
        args: ["-c", "developer_instructions={prompt}"],
        encode: "toml-string",
      },
      speedArgs: {
        fast: ["-c", "features.fast_mode=true", "-c", "service_tier=fast"],
      },
      thinkingLevels: [
        { id: "low", label: "Low" },
        { id: "medium", label: "Medium" },
        { id: "high", label: "High" },
        { id: "xhigh", label: "XHigh" },
      ],
      models: [
        { id: "gpt-5.6-sol", label: "GPT-5.6-Sol", thinkingLevels: CODEX_LEVELS_THROUGH_ULTRA },
        { id: "gpt-5.6-terra", label: "GPT-5.6-Terra", thinkingLevels: CODEX_LEVELS_THROUGH_ULTRA },
        { id: "gpt-5.6-luna", label: "GPT-5.6-Luna", thinkingLevels: CODEX_LEVELS_THROUGH_MAX },
        { id: "gpt-5.5", label: "GPT-5.5" },
        { id: "gpt-5.4", label: "GPT-5.4" },
        { id: "gpt-5.4-mini", label: "GPT-5.4-Mini" },
        { id: "gpt-5.3-codex-spark", label: "GPT-5.3-Codex-Spark" },
      ],
    },
    harness: CODEX_AGENTS_HARNESS,
  },
  {
    id: "grok",
    name: "Grok Build",
    bin: "grok",
    launch: "grok",
    login: "grok login",
    install: "https://docs.x.ai/build",
    stream: {
      dialect: "grok",
      args: ["--prompt-file", "/dev/stdin", "--output-format", "streaming-json"],
      accessArgs: {
        plan: ["--permission-mode", "plan"],
        standard: ["--permission-mode", "acceptEdits"],
        full: ["--permission-mode", "bypassPermissions"],
      },
      resumeArgs: ["--resume", "{session}"],
      modelArgs: ["--model", "{model}"],
      systemPrompt: { via: "args", args: ["--rules={prompt}"] },
      models: [
        { id: "grok-4.6", label: "Grok 4.6" },
        { id: "grok-4.5", label: "Grok 4.5" },
      ],
    },
    harness: {
      instruction: {
        global: { base: "home", segments: [".grok", "GROK.md"] },
        project: [
          { base: "projectRoot", segments: ["AGENTS.md"] },
          { base: "projectRoot", segments: ["GROK.md"] },
        ],
      },
      skills: {
        global: [
          { base: "home", segments: [".grok", "skills"] },
          { base: "home", segments: [".claude", "skills"] },
          { base: "home", segments: [".agents", "skills"] },
        ],
        project: [
          { base: "projectRoot", segments: [".grok", "skills"] },
          { base: "projectRoot", segments: [".claude", "skills"] },
        ],
      },
      mcp: [
        {
          scope: "global",
          template: { base: "home", segments: [".grok", "config.toml"] },
          format: "toml",
          keyPath: "mcp_servers",
        },
      ],
    },
  },
  {
    id: "opencode",
    name: "OpenCode",
    bin: "opencode",
    launch: "opencode",
    login: "opencode auth login",
    install: "https://opencode.ai",
    stream: {
      dialect: "opencode",
      args: ["run", "--format", "json", "--thinking"],
      accessArgs: {
        plan: ["--agent", "plan"],
        standard: ["--agent", "build"],
        full: ["--agent", "build", "--auto"],
      },
      resumeArgs: ["--session", "{session}"],
      modelArgs: ["--model", "{model}"],
      modelDiscovery: { args: ["models"], format: "lines" },
      systemPrompt: { via: "stdin-preamble" },
    },
    harness: {
      instruction: {
        global: {
          base: "home",
          segments: [".config", "opencode", "AGENTS.md"],
        },
        project: { base: "projectRoot", segments: ["AGENTS.md"] },
      },
      skills: {
        global: [
          { base: "home", segments: [".config", "opencode", "skills"] },
          { base: "home", segments: [".claude", "skills"] },
          { base: "home", segments: [".agents", "skills"] },
        ],
        project: [
          { base: "projectRoot", segments: [".opencode", "skills"] },
          { base: "projectRoot", segments: [".claude", "skills"] },
          { base: "projectRoot", segments: [".agents", "skills"] },
        ],
      },
      mcp: [
        {
          scope: "global",
          template: {
            base: "home",
            segments: [".config", "opencode", "opencode.json"],
          },
          format: "json",
          keyPath: "mcp",
        },
        {
          scope: "project",
          template: { base: "projectRoot", segments: ["opencode.json"] },
          format: "json",
          keyPath: "mcp",
        },
      ],
    },
  },
  {
    id: "ollama",
    name: "Ollama",
    bin: "ollama",
    launch: "ollama",
    install: "https://ollama.com/download",
    chat: { kind: "ollama" },
  },
  {
    id: "kodade-local",
    name: "KödLocal",
    bin: "node",
    launch: "node",
    install:
      "KödLocal needs Node.js for the desktop chat CLI — the model daemon runs without it.",
    remote: { bin: "kodade-local", launch: "kodade-local" },
    harness: KODLOCAL_AGENTS_HARNESS,
  },
];

export function availableProviders(
  providers: Provider[] = PROVIDERS,
  manifest: ReleaseManifest = RELEASE_MANIFEST,
): Provider[] {
  return manifest.features.local
    ? providers
    : providers.filter((provider) => provider.id !== "kodade-local");
}

export const AVAILABLE_PROVIDERS = availableProviders();

export function supportsChat(provider: Provider): boolean {
  return provider.stream !== undefined || provider.chat !== undefined;
}

export function isOllamaChat(provider: Provider | undefined): boolean {
  return provider?.chat?.kind === "ollama";
}

export function loginCommandFor(provider: Provider, remote = false): string {
  if (!remote || !provider.remote) return provider.login ?? provider.launch;
  if (!provider.login) return provider.remote.launch;
  return rewriteLeadingBin(provider.login, provider.bin, provider.remote.bin);
}

function rewriteLeadingBin(command: string, from: string, to: string): string {
  if (command === from) return to;
  return command.startsWith(`${from} `) ? `${to}${command.slice(from.length)}` : command;
}

export function versionToken(raw: string): string {
  const cleaned = raw.trim();
  const semver = cleaned.match(/\d+\.\d+(\.\d+)?([-+][\w.]+)?/);
  if (semver) return semver[0];
  const firstLine = cleaned.split(/\r?\n/)[0]?.trim() ?? "";
  return firstLine.slice(0, 24) || "installed";
}
