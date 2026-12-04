// Whether a refreshed system model shows a visitor something new about what Dustin runs: a system
// that was not there, a system that was private and is not, or a repo link that was not there. Those
// wait for his yes (system-model.yml); any other change merges on green.

/** @param {{ systems: { id: string, private?: boolean, repos?: string[] }[] }} before
 *  @param {{ systems: { id: string, private?: boolean, repos?: string[] }[] }} after
 *  @returns {string[]} one line per new exposure; empty when there is none */
export function newExposure(before, after) {
  const old = new Map(before.systems.map((s) => [s.id, s]));
  const found = [];
  for (const system of after.systems) {
    const was = old.get(system.id);
    if (!was) {
      found.push(`${system.id}: new system`);
      continue;
    }
    if (was.private && !system.private) found.push(`${system.id}: now public`);
    for (const repo of system.repos ?? []) {
      if (!(was.repos ?? []).includes(repo)) found.push(`${system.id}: new repo link ${repo}`);
    }
  }
  return found;
}
