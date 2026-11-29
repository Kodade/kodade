import { describe, expect, it } from "vitest";
import {
  COMMAND_REFERENCE,
  commandLabel,
  isAbortCommand,
  isSubmittingCommand,
  parseVoiceCommand,
  type VoiceCommand,
} from "./grammar";

function parsedCommand(transcript: string): VoiceCommand {
  const result = parseVoiceCommand(transcript);
  if (result.type !== "command") {
    throw new Error(`expected a command for "${transcript}", got dictation`);
  }
  return result.command;
}

describe("parseVoiceCommand — recognized commands", () => {
  const recognized: [string, VoiceCommand][] = [
    ["new terminal", { kind: "new-session" }],
    ["New Terminal", { kind: "new-session" }],
    ["new session", { kind: "new-session" }],
    ["new tab", { kind: "new-session" }],
    ["create terminal", { kind: "new-session" }],
    ["terminal 2", { kind: "switch-terminal", index: 2 }],
    ["terminal two", { kind: "switch-terminal", index: 2 }],
    ["switch to terminal 3", { kind: "switch-terminal", index: 3 }],
    ["go to terminal 1", { kind: "switch-terminal", index: 1 }],
    ["focus session 4", { kind: "switch-terminal", index: 4 }],
    ["jump to tab twelve", { kind: "switch-terminal", index: 12 }],
    ["next terminal", { kind: "next-terminal" }],
    ["next session", { kind: "next-terminal" }],
    ["previous terminal", { kind: "prev-terminal" }],
    ["prev terminal", { kind: "prev-terminal" }],
    ["send", { kind: "send" }],
    ["send it", { kind: "send" }],
    ["submit", { kind: "send" }],
    ["run it", { kind: "send" }],
    ["cancel", { kind: "cancel" }],
    ["never mind", { kind: "cancel" }],
    ["discard", { kind: "discard" }],
    ["scratch that", { kind: "discard" }],
  ];

  it.each(recognized)("parses %j as a command", (transcript, expected) => {
    expect(parseVoiceCommand(transcript)).toEqual({
      type: "command",
      command: expected,
    });
  });

  it("is tolerant of surrounding punctuation and whitespace", () => {
    expect(parsedCommand("  New terminal!  ")).toEqual({ kind: "new-session" });
    expect(parsedCommand("send.")).toEqual({ kind: "send" });
    expect(parsedCommand("terminal, 2")).toEqual({
      kind: "switch-terminal",
      index: 2,
    });
  });
});

describe("parseVoiceCommand — near-misses fall through to dictation", () => {
  const dictation = [
    "",
    "   ",
    "new terminal window on the left",
    "open the new terminal and run the build",
    "switch to terminal two after you finish",
    "send the file to bob",
    "send this pull request when it is ready",
    "please submit the form for me",
    "run it through the linter first",
    "terminal",
    "terminal to",
    "go to the terminal",
    "delete the project",
    "delete terminal 2",
    "remove that session",
    "cancel the deployment",
    "discard the changes in the editor",
    "add a new test for the parser",
  ];

  it.each(dictation)("falls through for %j", (transcript) => {
    expect(parseVoiceCommand(transcript)).toEqual({ type: "dictation" });
  });

  it("does not match a switch to terminal 0 or a non-positive index", () => {
    expect(parseVoiceCommand("terminal 0")).toEqual({ type: "dictation" });
  });
});

describe("command classification helpers", () => {
  it("marks only send as submitting", () => {
    expect(isSubmittingCommand({ kind: "send" })).toBe(true);
    expect(isSubmittingCommand({ kind: "new-session" })).toBe(false);
    expect(isSubmittingCommand({ kind: "switch-terminal", index: 2 })).toBe(false);
  });

  it("marks cancel and discard as aborts, nothing else", () => {
    expect(isAbortCommand({ kind: "cancel" })).toBe(true);
    expect(isAbortCommand({ kind: "discard" })).toBe(true);
    expect(isAbortCommand({ kind: "send" })).toBe(false);
    expect(isAbortCommand({ kind: "new-session" })).toBe(false);
  });

  it("labels every command kind", () => {
    expect(commandLabel({ kind: "new-session" })).toBe("New terminal");
    expect(commandLabel({ kind: "switch-terminal", index: 3 })).toBe(
      "Switch to terminal 3",
    );
    expect(commandLabel({ kind: "send" })).toBe("Send to terminal");
  });

  it("keeps a discoverable command reference", () => {
    expect(COMMAND_REFERENCE.length).toBeGreaterThan(0);
    for (const row of COMMAND_REFERENCE) {
      expect(parseVoiceCommand(row.example).type).toBe("command");
    }
  });
});
