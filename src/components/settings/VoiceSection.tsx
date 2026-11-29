import { voiceStore } from "../../store/appStore";
import { VoiceSettings } from "../../voice/VoiceSettings";
import { SettingsPanel } from "./SettingsCard";

export function VoiceSection() {
  return (
    <SettingsPanel>
      <VoiceSettings store={voiceStore} />
    </SettingsPanel>
  );
}
