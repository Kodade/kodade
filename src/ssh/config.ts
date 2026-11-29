import type { SshHost } from "./model";

export type ParsedSshConfig = {
  hosts: SshHost[];
  includes: string[];
};

function isConcreteAlias(alias: string): boolean {
  return alias.length > 0 && !alias.includes("*") && !alias.includes("?") && !alias.startsWith("!");
}

function splitKeyValue(line: string): { key: string; value: string } | null {
  const match = line.match(/^([^\s=]+)\s*=?\s*(.*)$/);
  if (!match) return null;
  return { key: match[1], value: match[2].trim() };
}

export function parseSshConfig(text: string): ParsedSshConfig {
  const order: string[] = [];
  const byAlias = new Map<string, SshHost>();
  const includes: string[] = [];

  let current: SshHost[] = [];

  for (const rawLine of text.split(/\r\n|\r|\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;

    const split = splitKeyValue(line);
    if (!split) continue;
    const key = split.key.toLowerCase();

    if (key === "match") {
      current = [];
      continue;
    }

    if (key === "host") {
      current = [];
      for (const alias of split.value.split(/\s+/).filter(Boolean)) {
        if (!isConcreteAlias(alias)) continue;
        let host = byAlias.get(alias);
        if (!host) {
          host = { alias };
          byAlias.set(alias, host);
          order.push(alias);
        }
        current.push(host);
      }
      continue;
    }

    if (key === "include") {
      for (const path of split.value.split(/\s+/).filter(Boolean)) includes.push(path);
      continue;
    }

    if (current.length === 0) continue;

    if (key === "hostname") {
      for (const host of current) if (host.hostName === undefined) host.hostName = split.value;
    } else if (key === "user") {
      for (const host of current) if (host.user === undefined) host.user = split.value;
    } else if (key === "port") {
      const port = Number.parseInt(split.value, 10);
      if (Number.isInteger(port) && port > 0 && port <= 65535) {
        for (const host of current) if (host.port === undefined) host.port = port;
      }
    }
  }

  return { hosts: order.map((alias) => byAlias.get(alias)!), includes };
}
