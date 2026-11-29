import type { ConnectionTransport } from "./connection";

export type ConnectionProvenance = "official vendor" | "MCP reference implementation";

export type ConnectionCatalogEntry = {
  id: string;
  name: string;
  serverName: string;
  summary: string;
  transports: ConnectionTransport[];
  authNote: string;
  provenance: ConnectionProvenance;
  docsUrl: string;
  badges?: string[];
};

export const CONNECTIONS_CATALOG: ConnectionCatalogEntry[] = [
  {
    id: "vidiq",
    name: "vidIQ",
    serverName: "vidiq",
    summary: "Read-only YouTube channel research and analytics from your vidIQ account.",
    transports: [{ kind: "http", url: "https://mcp.vidiq.com/mcp" }],
    authNote:
      "OAuth 2.0 browser flow, or an API key from your vidIQ account settings " +
      "(app.vidiq.com/account/settings/mcp). Plan/credit-dependent.",
    provenance: "official vendor",
    docsUrl: "https://vidiq.com/mcp/",
  },
  {
    id: "fal-docs",
    name: "fal Docs",
    serverName: "fal-docs",
    summary: "Search fal.ai documentation. Docs search only — not a model-execution server.",
    transports: [{ kind: "http", url: "https://fal.ai/docs/mcp" }],
    authNote: "No authentication — documentation search only.",
    provenance: "official vendor",
    docsUrl: "https://fal.ai/docs/mcp",
  },
  {
    id: "gmail",
    name: "Gmail",
    serverName: "gmail",
    summary: "Google's official Gmail MCP server.",
    transports: [{ kind: "http", url: "https://gmailmcp.googleapis.com/mcp/v1" }],
    authNote:
      "Bring your own GCP OAuth client. Ködade never handles the credential; " +
      "you enroll and configure it yourself.",
    provenance: "official vendor",
    docsUrl: "https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server",
    badges: [
      "Google Workspace Developer Preview — requires enrollment and your own GCP OAuth client",
    ],
  },
  {
    id: "github",
    name: "GitHub",
    serverName: "github",
    summary: "GitHub's official MCP server for repositories, issues, and pull requests.",
    transports: [{ kind: "http", url: "https://api.githubcopilot.com/mcp/" }],
    authNote:
      "OAuth, or a personal access token (GITHUB_PERSONAL_ACCESS_TOKEN) you set " +
      "in your own CLI config.",
    provenance: "official vendor",
    docsUrl: "https://github.com/github/github-mcp-server",
  },
  {
    id: "notion",
    name: "Notion",
    serverName: "notion",
    summary: "Notion's official MCP server for pages, databases, and search.",
    transports: [
      { kind: "http", url: "https://mcp.notion.com/mcp" },
      { kind: "stdio", command: "npx", args: ["-y", "@notionhq/notion-mcp-server"] },
    ],
    authNote:
      "OAuth on the remote endpoint; a NOTION_TOKEN (set in your own environment) " +
      "for the local stdio server.",
    provenance: "official vendor",
    docsUrl: "https://github.com/makenotion/notion-mcp-server",
  },
  {
    id: "context7",
    name: "Context7",
    serverName: "context7",
    summary: "Up-to-date library and framework documentation for coding tasks.",
    transports: [
      { kind: "http", url: "https://mcp.context7.com/mcp" },
      { kind: "stdio", command: "npx", args: ["-y", "@upstash/context7-mcp"] },
    ],
    authNote: "Optional API key; works keyless with rate limits.",
    provenance: "official vendor",
    docsUrl: "https://github.com/upstash/context7",
  },
  {
    id: "playwright",
    name: "Playwright",
    serverName: "playwright",
    summary: "Microsoft's Playwright MCP server for browser automation.",
    transports: [{ kind: "stdio", command: "npx", args: ["@playwright/mcp@latest"] }],
    authNote: "No authentication.",
    provenance: "official vendor",
    docsUrl: "https://github.com/microsoft/playwright-mcp",
  },
  {
    id: "fetch",
    name: "Fetch",
    serverName: "fetch",
    summary: "Fetch a URL and return its content as text for the model to read.",
    transports: [{ kind: "stdio", command: "uvx", args: ["mcp-server-fetch"] }],
    authNote: "No authentication.",
    provenance: "MCP reference implementation",
    docsUrl: "https://github.com/modelcontextprotocol/servers/tree/main/src/fetch",
  },
];

export function catalogEntry(id: string): ConnectionCatalogEntry | undefined {
  return CONNECTIONS_CATALOG.find((entry) => entry.id === id);
}
