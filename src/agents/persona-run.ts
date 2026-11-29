import type { AgentPersona } from "./persona";

export type PersonaDraftInput = {
  outcome: string;
  providerId: string;
};

export function personaDraftInput(persona: AgentPersona): PersonaDraftInput {
  return { outcome: persona.prompt, providerId: persona.providerId };
}

export function personaTaskTitle(personaName: string, now: number): string {
  const name = personaName.trim() || "Agent";
  const date = new Date(now).toISOString().slice(0, 10);
  return `${name} — ${date}`;
}
