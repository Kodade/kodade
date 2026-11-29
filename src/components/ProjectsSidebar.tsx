import { SettingsEntry } from "./settings/SettingsEntry";
import { ChatThreadsSection } from "./chat/ChatThreadsSection";
import { KodworkSection } from "./kodwork/KodworkSection";
import { RELEASE_MANIFEST } from "../release/manifest";
import { SidebarChrome, SidebarRemoteSection } from "./sidebar/chrome";
import { FullWorkspaceSidebar } from "./workspace/projection";

export {
  FullWorkspaceProjection,
  FullWorkspaceSidebar,
  projectWorkspaceView,
} from "./workspace/projection";
export { ProjectRail } from "./ProjectRail";

export function ProjectsSidebar() {
  return (
    <SidebarChrome
      renderFull={({ projects, appearance, activeProjectId, actions }) => (
        <FullWorkspaceSidebar
          view={{ reducedMotion: false, groups: [] }}
          projects={projects}
          appearance={appearance}
          activeProjectId={activeProjectId}
          actions={actions}
          showTerminalShelf={false}
          lead={<ChatThreadsSection />}
          supplemental={
            <>
              {RELEASE_MANIFEST.features.work && <KodworkSection />}
              {RELEASE_MANIFEST.features.ssh ? <SidebarRemoteSection /> : null}
            </>
          }
          footer={<SettingsEntry />}
        />
      )}
    />
  );
}
