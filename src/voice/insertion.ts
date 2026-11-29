import { frameBracketedPaste } from "../terminal/paste";

const TEXT_INPUT_TYPES = new Set([
  "text",
  "search",
  "url",
  "email",
  "password",
  "tel",
]);

export function frameForInsertion(text: string, bracketedPaste: boolean): string {
  const cleaned = text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
  const trimmed = cleaned.replace(/(?:\r\n|[\r\n])+$/, "");
  if (bracketedPaste) return frameBracketedPaste(trimmed);
  return trimmed.replace(/(?:\r\n|[\r\n])+/g, " ");
}

export function terminalTextForInsertion(
  sessionId: string,
  text: string,
  bracketedPasteMode: (sessionId: string) => boolean,
): string {
  return frameForInsertion(text, bracketedPasteMode(sessionId));
}

type Editable = HTMLInputElement | HTMLTextAreaElement | HTMLElement;

export function isTextInsertionTarget(element: Element | null): element is Editable {
  return (
    (element instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(element.type)) ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLElement && element.isContentEditable
  );
}

export function insertAtCaret(element: Editable, text: string): void {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    const start = element.selectionStart ?? element.value.length;
    const end = element.selectionEnd ?? start;
    element.setRangeText(text, start, end, "end");
  } else {
    const selection = window.getSelection();
    if (selection?.rangeCount) {
      const range = selection.getRangeAt(0);
      range.deleteContents();
      range.insertNode(document.createTextNode(text));
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
    } else {
      element.append(text);
    }
  }
  element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
}
