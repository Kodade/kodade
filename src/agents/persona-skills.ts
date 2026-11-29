import type { KodSkillsModel } from "../harness/kodskills";
import type { AgentPersona } from "./persona";

export type PersonaSkillPlan = {
  skillIds: string[];
  targetIds: string[];
  notice: string | null;
};

function empty(): PersonaSkillPlan {
  return { skillIds: [], targetIds: [], notice: null };
}

const PRESENT = new Set(["installed", "update"]);

export function planPersonaSkills(
  persona: AgentPersona,
  model: KodSkillsModel | null,
  providerLabel: string = persona.providerId,
): PersonaSkillPlan {
  if (persona.skills.length === 0) return empty();
  if (!model) {
    return {
      ...empty(),
      notice: `Couldn't check installed KödSkills, so this agent's skills weren't installed for ${providerLabel}. The run still launches.`,
    };
  }

  const targets = model.targets.filter(
    (target) => target.cli === persona.providerId || target.clis.includes(persona.providerId),
  );
  if (targets.length === 0) {
    return {
      ...empty(),
      notice: `${providerLabel} has no managed KödSkills folder, so this agent's skills weren't installed. The run still launches.`,
    };
  }

  const targetIds = new Set(targets.map((target) => target.id));
  const known = new Set(model.pack.skills.map((skill) => skill.id));
  const unknown = persona.skills.filter((id) => !known.has(id));

  const install: string[] = [];
  const blocked: string[] = [];
  const partial: string[] = [];
  for (const skillId of persona.skills) {
    if (!known.has(skillId)) continue;
    const cells = model.cells.filter(
      (cell) => cell.skillId === skillId && targetIds.has(cell.targetId),
    );
    if (cells.length === 0) continue;
    const stuck = cells.filter(
      (cell) => cell.status !== "ready" && !PRESENT.has(cell.status),
    );
    if (cells.some((cell) => cell.status === "ready")) {
      install.push(skillId);
      if (stuck.length > 0) partial.push(skillId);
      continue;
    }
    if (!cells.some((cell) => PRESENT.has(cell.status))) blocked.push(skillId);
  }

  const problems: string[] = [];
  if (unknown.length > 0) {
    problems.push(`${unknown.join(", ")} ${plural(unknown, "is", "are")} no longer in the KödSkills pack`);
  }
  if (blocked.length > 0) {
    problems.push(`${blocked.join(", ")} can't be installed automatically (conflicting or externally managed files)`);
  }
  if (partial.length > 0) {
    problems.push(`${partial.join(", ")} ${plural(partial, "installs", "install")} into only some of ${providerLabel}'s skills folders`);
  }

  return {
    skillIds: install,
    targetIds: [...targetIds],
    notice:
      problems.length === 0
        ? null
        : `Some skills need attention: ${problems.join("; ")}. The run still launches.`,
  };
}

function plural(list: readonly unknown[], one: string, many: string): string {
  return list.length === 1 ? one : many;
}
