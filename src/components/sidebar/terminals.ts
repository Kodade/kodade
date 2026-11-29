import { isChatSession, isWorkSession, type SessionMeta } from "../../store/projects";

export type TerminalGroup = {
  root: SessionMeta;
  children: SessionMeta[];
};

export function projectTerminalGroups(
  sessions: SessionMeta[],
  projectId: string,
): TerminalGroup[] {
  const ownedIds = new Set(
    sessions
      .filter((session) => isChatSession(session) || isWorkSession(session))
      .map((session) => session.id),
  );
  const terminals = sessions.filter(
    (session) =>
      session.projectId === projectId &&
      !isChatSession(session) &&
      !isWorkSession(session) &&
      !(session.workspaceId && ownedIds.has(session.workspaceId)),
  );
  const terminalIds = new Set(terminals.map((session) => session.id));
  const groups: TerminalGroup[] = [];
  const byRootId = new Map<string, TerminalGroup>();

  for (const session of terminals) {
    const isRoot =
      !session.workspaceId ||
      session.workspaceId === session.id ||
      !terminalIds.has(session.workspaceId);
    if (!isRoot) continue;
    const group: TerminalGroup = { root: session, children: [] };
    groups.push(group);
    byRootId.set(session.id, group);
  }
  for (const session of terminals) {
    if (byRootId.has(session.id)) continue;
    if (byRootId.has(session.workspaceId!)) continue;
    const group: TerminalGroup = { root: session, children: [] };
    groups.push(group);
    byRootId.set(session.id, group);
  }
  for (const session of terminals) {
    if (byRootId.has(session.id)) continue;
    byRootId.get(session.workspaceId!)!.children.push(session);
  }
  return groups;
}
