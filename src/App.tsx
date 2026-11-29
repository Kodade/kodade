import { useEffect } from "react";
import { useStore } from "zustand";
import { TitleBar } from "./components/TitleBar";
import { SettingsPage } from "./components/settings/SettingsPage";
import { ShellV2 } from "./components/shell/ShellV2";
import { initApp, sshStore } from "./store/appStore";
import { settingsViewStore } from "./store/settingsView";
import { listenForSshFocusRefresh } from "./ssh/refresh";
import { RELEASE_MANIFEST } from "./release/manifest";
import { UpdateNotice } from "./update/UpdateNotice";
import { checkForUpdateOnLaunch } from "./update/updater";

export default function App() {
  useEffect(() => {
    void initApp();
  }, []);

  useEffect(() => {
    checkForUpdateOnLaunch();
  }, []);

  useEffect(
    () =>
      RELEASE_MANIFEST.features.ssh
        ? listenForSshFocusRefresh(sshStore)
        : undefined,
    [],
  );

  const settingsOpen = useStore(settingsViewStore, (s) => s.section !== null);

  return (
    <main className="flex h-full min-h-0 w-full min-w-0 max-w-full flex-col overflow-hidden bg-bg text-text">
      <TitleBar />
      <div className="relative flex min-h-0 min-w-0 max-w-full flex-1 overflow-hidden">
        <div
          className="flex min-h-0 min-w-0 max-w-full flex-1 overflow-hidden"
          inert={settingsOpen}
        >
          <ShellV2 />
        </div>
        {settingsOpen && <SettingsPage className="absolute inset-0 z-20" />}
      </div>
      <UpdateNotice />
    </main>
  );
}
