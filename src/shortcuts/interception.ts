import { BINDINGS, comboFor, detectMacPlatform } from "./bindings";
import { eventMatchesCombo, isAppChord, parseCombo } from "./match";

export function shouldInterceptXtermKey(
  event: KeyboardEvent,
  isMac = detectMacPlatform(),
): boolean {
  return BINDINGS.some(
    (binding) =>
      isAppChord(comboFor(binding.id)) &&
      eventMatchesCombo(event, parseCombo(comboFor(binding.id)), isMac),
  );
}
