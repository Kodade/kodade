import { RemoteHostsSection } from "../RemoteHostsSection";
import { SettingsPanel } from "./SettingsCard";

export function SshSection() {
  return (
    <SettingsPanel>
      <RemoteHostsSection />
    </SettingsPanel>
  );
}
