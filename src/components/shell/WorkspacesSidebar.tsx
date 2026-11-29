import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import {
  activityModule as defaultActivityModule,
  agentsStore,
  appStore,
  chatStore,
  filesStore,
  kodworkStore,
  themeStore,
} from "../../store/appStore";
import type { ActivityModule, WorkspaceGroupKind } from "../../activity/activity";
import type { ChatState } from "../../chat/store";
import type { KodworkState } from "../../kodwork/store";
import type { ProjectsState } from "../../store/projects";
import { isChatSession, isWorkSession } from "../../store/projects";
import { RELEASE_MANIFEST, type ReleaseManifest } from "../../release/manifest";
import { SettingsEntry } from "../settings/SettingsEntry";
import { SidebarChrome, SidebarRemoteSection } from "../sidebar/chrome";
import {
  ChatThreadRow,
  SidebarProjectGroup,
  TaskGroups,
  TerminalSessionRow,
} from "../sidebar/rows";
import { projectTerminalGroups } from "../sidebar/terminals";
import { FullWorkspaceSidebar } from "../workspace/projection";
import { openAgentRun } from "./agent-runs";

export function WorkspacesSidebar() {
  return (
    <SidebarChrome
      title="workspaces"
      renderFull={({ projects, appearance, activeProjectId, actions }) => (
        <FullWorkspaceSidebar
          view={{ reducedMotion: false, groups: [] }}
          projects={projects}
          appearance={appearance}
          activeProjectId={activeProjectId}
          actions={actions}
          showTerminalShelf={false}
          lead={<WorkspacesSection />}
          supplemental={
            RELEASE_MANIFEST.features.ssh ? <SidebarRemoteSection /> : null
          }
          footer={<SettingsEntry />}
        />
      )}
    />
  );
}

export function WorkspacesSection({
  projectsStore = appStore,
  chatThreadsStore = chatStore,
  workStore = kodworkStore,
  activity = defaultActivityModule,
  manifest = RELEASE_MANIFEST,
}: {
  projectsStore?: StoreApi<ProjectsState>;
  chatThreadsStore?: StoreApi<ChatState>;
  workStore?: StoreApi<KodworkState>;
  activity?: ActivityModule;
  manifest?: ReleaseManifest;
} = {}) {
  const projects = useStore(projectsStore, (s) => s.projects);
  const sessions = useStore(projectsStore, (s) => s.sessions);
  const expanded = useStore(projectsStore, (s) => s.expandedProjects);
  const activeProjectId = useStore(projectsStore, (s) => s.activeProjectId);
  const activeSessionByProject = useStore(
    projectsStore,
    (s) => s.activeSessionByProject,
  );
  const threads = useStore(chatThreadsStore, (s) => s.threads);
  const tasks = useStore(workStore, (s) => s.tasks);
  const appearance = useStore(themeStore, (s) => s.resolved.appearance);

  if (projects.length === 0) return null;

  const workEnabled = manifest.features.work;

  const view = activity.workspaceView(Date.now());
  const projectedGroup = new Map<string, WorkspaceGroupKind>(
    view.groups.flatMap((group) =>
      group.sessions.map((session) => [session.sessionId, group.kind] as const),
    ),
  );

  return (
    <section className="mb-4" aria-label="Workspaces" data-testid="workspaces">
      <div className="mt-1 space-y-0.5">
        {projects.map((project) => {
          const projectSessions = sessions.filter(
            (session) => session.projectId === project.id,
          );
          const chats = projectSessions.filter(isChatSession);
          const workSessions = workEnabled
            ? projectSessions.filter(isWorkSession)
            : [];
          const terminals = projectTerminalGroups(sessions, project.id);
          const terminalCount = terminals.reduce(
            (sum, group) => sum + 1 + group.children.length,
            0,
          );
          const open = expanded[project.id] ?? project.id === activeProjectId;
          const activeSessionId =
            project.id === activeProjectId
              ? activeSessionByProject[project.id]
              : undefined;
          return (
            <SidebarProjectGroup
              key={project.id}
              project={project}
              open={open}
              count={chats.length + terminalCount + workSessions.length}
              appearance={appearance}
              projectsStore={projectsStore}
              expandNoun="sessions"
            >
              {open && chats.length + terminals.length + workSessions.length > 0 && (
                <div data-workspace-sessions={project.id}>
                  {chats.length > 0 && (
                    <ul className="ml-3 space-y-0.5 border-l border-border pl-2">
                      {chats.map((session) => (
                        <ChatThreadRow
                          key={session.id}
                          session={session}
                          thread={threads[session.id]}
                          selected={activeSessionId === session.id}
                          onActivate={() => {
                            void projectsStore
                              .getState()
                              .activateSession(project.id, session.id);
                          }}
                          onClose={() => {
                            void projectsStore
                              .getState()
                              .closeWorkspace(session.id);
                          }}
                        />
                      ))}
                    </ul>
                  )}
                  {terminals.length > 0 && (
                    <ul
                      data-workspace-terminals={project.id}
                      className="ml-3 space-y-0.5 border-l border-border pl-2"
                    >
                      {terminals.flatMap((group) =>
                        [group.root, ...group.children].map((session) => (
                          <TerminalSessionRow
                            key={session.id}
                            session={session}
                            nested={session.id !== group.root.id}
                            selected={activeSessionId === session.id}
                            onActivate={() => {
                              void projectsStore
                                .getState()
                                .activateSession(project.id, session.id);
                            }}
                            onClose={() => {
                              const store = projectsStore.getState();
                              if (session.id === group.root.id) {
                                void store.closeWorkspace(session.id);
                              } else {
                                void store.closeSession(session.id);
                              }
                            }}
                          />
                        )),
                      )}
                    </ul>
                  )}
                  {workSessions.length > 0 && (
                    <TaskGroups
                      sessions={workSessions}
                      tasks={tasks}
                      projectedGroup={projectedGroup}
                      onOpen={(taskId) => {
                        void openAgentRun(
                          workStore,
                          agentsStore,
                          project.id,
                          taskId,
                        ).then(() => {
                          const state = projectsStore.getState();
                          state.setShellLayout({
                            ...state.shellLayout,
                            activeTab: "task",
                          });
                        });
                      }}
                      onClose={(taskId) => {
                        if (agentsStore.getState().selectedRunTaskId === taskId) {
                          agentsStore.getState().selectRun(null);
                        }
                        filesStore.getState().closeTab({ kind: "kodwork", taskId });
                        void projectsStore.getState().closeSession(taskId);
                      }}
                    />
                  )}
                </div>
              )}
            </SidebarProjectGroup>
          );
        })}
      </div>
    </section>
  );
}
