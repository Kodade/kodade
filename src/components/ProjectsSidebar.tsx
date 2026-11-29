import { SettingsEntry } from "./settings/SettingsEntry";
import { ChatThreadsSection } from "./chat/ChatThreadsSection";
import { KodworkSection } from "./kodwork/KodworkSection";
import { RELEASE_MANIFEST } from "../release/manifest";
import { SidebarChrome, SidebarRemoteSection } from "./sidebar/chrome";
import { FullWorkspaceSidebar } from "./workspace/FullWorkspaceSidebar";

export function ProjectsSidebar() {
  return (
    <SidebarChrome
      renderFull={({ actions }) => (
        <FullWorkspaceSidebar
          actions={actions}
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
