import { UpdateCheckAction } from "../../update/UpdateCheckAction";
import { GeneralSection } from "./GeneralSection";
import { KeybindingsSection } from "./KeybindingsSection";
import { SettingsBlock } from "./SettingsCard";

export function GeneralSettingsSection() {
  return (
    <div className="space-y-6">
      <GeneralSection />
      <UpdateCheckAction />
      <SettingsBlock
        title="keybindings"
        description="Every shortcut Ködade handles."
      >
        <KeybindingsSection />
      </SettingsBlock>
    </div>
  );
}
