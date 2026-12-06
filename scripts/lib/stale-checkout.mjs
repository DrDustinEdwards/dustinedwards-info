// A remote content sync builds the rendered tables from the checkout and deletes the rendered rows the checkout does
// not hold. The source is D1 (`source_files`): a save made through Carrel is there and may not be in this checkout, so
// a sync from an unpulled checkout would write the older text over the newer and delete a page that was only ever
// saved. `staleSources` names every path where the checkout and D1 differ; sync refuses when it names any.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { blobSha } from "./content-source.mjs";

/**
 * @param {{ path: string, sha: string }[]} rows source_files: the version D1 holds for each path
 * @param {string[]} tracked the source paths git tracks in this checkout
 * @param {string} root the checkout
 * @returns {string[]} one line per path where the checkout is not D1's copy
 */
export function staleSources(rows, tracked, root) {
  /** @type {string[]} */
  const problems = [];
  const held = new Set(rows.map((r) => r.path));
  for (const row of rows) {
    const at = path.join(root, row.path);
    if (!existsSync(at)) problems.push(`${row.path}: D1 holds it, the checkout does not`);
    else if (blobSha(readFileSync(at)) !== row.sha)
      problems.push(`${row.path}: the checkout's text differs from D1's`);
  }
  for (const file of tracked)
    if (!held.has(file))
      problems.push(`${file}: the checkout has it, D1 does not (a save deleted it)`);
  return problems;
}
