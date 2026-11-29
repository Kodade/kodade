import type { VoiceCommand } from "./commands/grammar";

export const MIN_CAPTURE_MS = 300;

export type VoiceMode = "dictation" | "command";

export type VoiceTarget =
  | {
      kind: "terminal";
      sessionId: string;
      anchor?: DOMRect;
    }
  | {
      kind: "text-input";
      element: HTMLInputElement | HTMLTextAreaElement | HTMLElement;
      anchor?: DOMRect;
    };

export type VoiceState =
  | { phase: "idle"; level: number; notice?: string }
  | { phase: "no-model"; level: number }
  | { phase: "downloading"; level: number; downloaded: number; total: number | null }
  | {
      phase: "capturing";
      level: number;
      startedAt: number | null;
      target: VoiceTarget;
      utteranceId?: string;
      partial?: string;
      mode: VoiceMode;
    }
  | {
      phase: "transcribing";
      level: number;
      target: VoiceTarget;
      utteranceId: string;
      mode: VoiceMode;
    }
  | {
      phase: "command";
      level: number;
      command: VoiceCommand;
      label: string;
    }
  | {
      phase: "review";
      level: number;
      text: string;
      target: VoiceTarget;
      error?: string;
    }
  | { phase: "inserting"; level: number; text: string; target: VoiceTarget }
  | { phase: "error"; level: number; message: string };

export type VoiceEvent =
  | { type: "capture-requested"; at: number; target: VoiceTarget; mode?: VoiceMode }
  | { type: "capture-acknowledged"; at: number }
  | { type: "capture-started"; utteranceId: string }
  | { type: "released"; at: number }
  | { type: "level"; rms: number }
  | { type: "partial"; text: string }
  | { type: "transcribing" }
  | { type: "command-pending"; command: VoiceCommand; label: string }
  | { type: "command-resolved"; notice?: string }
  | { type: "transcript-ready"; text: string; reviewBeforeInsert: boolean }
  | { type: "insertion-started"; text: string }
  | { type: "empty-transcript" }
  | { type: "model-missing" }
  | { type: "target-missing" }
  | { type: "download-started" }
  | { type: "download-progress"; downloaded: number; total: number | null }
  | { type: "downloaded" }
  | { type: "error"; message: string }
  | { type: "review-error"; message: string }
  | { type: "device-lost" }
  | { type: "cancelled" }
  | { type: "inserted" }
  | { type: "discarded" }
  | { type: "dismissed" }
  | { type: "idle-timeout" };

export const initialVoiceState: VoiceState = { phase: "idle", level: 0 };

function idle(notice?: string): VoiceState {
  return notice ? { phase: "idle", level: 0, notice } : initialVoiceState;
}

export function reduceVoice(state: VoiceState, event: VoiceEvent): VoiceState {
  switch (event.type) {
    case "capture-requested":
      if (state.phase !== "idle" && state.phase !== "error") return state;
      return {
        phase: "capturing",
        level: 0,
        startedAt: null,
        target: event.target,
        mode: event.mode ?? "dictation",
      };

    case "capture-acknowledged":
      return state.phase === "capturing"
        ? { ...state, startedAt: event.at }
        : state;

    case "capture-started":
      return state.phase === "capturing"
        ? { ...state, utteranceId: event.utteranceId }
        : state;

    case "released":
      if (state.phase !== "capturing") return state;
      if (
        state.startedAt === null ||
        !state.utteranceId ||
        event.at - state.startedAt < MIN_CAPTURE_MS
      )
        return idle();
      return {
        phase: "transcribing",
        level: 0,
        target: state.target,
        utteranceId: state.utteranceId,
        mode: state.mode,
      };

    case "level":
      return state.phase === "capturing"
        ? { ...state, level: Math.max(0, Math.min(1, event.rms)) }
        : state;

    case "partial":
      return state.phase === "capturing" ? { ...state, partial: event.text } : state;

    case "transcribing":
      return state.phase === "capturing" && state.utteranceId
        ? {
            phase: "transcribing",
            level: 0,
            target: state.target,
            utteranceId: state.utteranceId,
            mode: state.mode,
          }
        : state;

    case "command-pending":
      return state.phase === "transcribing"
        ? {
            phase: "command",
            level: 0,
            command: event.command,
            label: event.label,
          }
        : state;

    case "command-resolved":
      return state.phase === "command" || state.phase === "transcribing"
        ? idle(event.notice)
        : state;

    case "transcript-ready":
      if (state.phase !== "transcribing") return state;
      return event.reviewBeforeInsert
        ? { phase: "review", level: 0, text: event.text, target: state.target }
        : state;

    case "insertion-started":
      return state.phase === "review" || state.phase === "transcribing"
        ? {
            phase: "inserting",
            level: 0,
            text: event.text,
            target: state.target,
          }
        : state;

    case "empty-transcript":
      return state.phase === "transcribing" ? idle("Didn't catch that.") : state;

    case "model-missing":
      return state.phase === "idle" || state.phase === "error" || state.phase === "capturing"
        ? { phase: "no-model", level: 0 }
        : state;

    case "target-missing":
      return state.phase === "idle" || state.phase === "error"
        ? idle("Focus a terminal or text field first.")
        : state;

    case "download-started":
      return state.phase === "no-model" || state.phase === "idle" || state.phase === "error"
        ? { phase: "downloading", level: 0, downloaded: 0, total: null }
        : state;

    case "download-progress":
      return state.phase === "downloading"
        ? { ...state, downloaded: event.downloaded, total: event.total }
        : state;

    case "downloaded":
      return state.phase === "downloading" ? idle() : state;

    case "device-lost":
      return idle("Microphone disconnected.");

    case "error":
      return { phase: "error", level: 0, message: event.message };

    case "review-error":
      return state.phase === "review" ? { ...state, error: event.message } : state;

    case "cancelled":
    case "inserted":
    case "discarded":
    case "dismissed":
      return idle();

    case "idle-timeout":
      return state;
  }
}
