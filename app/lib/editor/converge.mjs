import { errorMessage } from "@dustinedwards/site-runtime/log";

/**
 * A name string, not a class: the thrower is .mjs and the catcher is .ts, and instanceof across
 * two build graphs breaks when a bundler duplicates the module.
 */
export const DIVERGENCE_ERROR_NAME = "D1DivergenceError";

/**
 * @param {{ slug: string, commitSha: string, attempts: number, cause?: unknown, subject?: string, repair?: string }} facts
 * @returns {string}
 */
function divergenceMessage({
  slug,
  commitSha,
  attempts,
  cause,
  subject = `The post "${slug}"`,
  repair = "run sync_posts, or press Re-render every post on /admin/tools, either of which rebuilds this row from the stored source",
}) {
  const reason = cause instanceof Error ? cause.message : String(cause ?? "unknown");
  return (
    `${subject} WAS saved as revision ${commitSha}, and the database index ` +
    `could not be updated after ${attempts} attempt(s): ${reason}. ` +
    `Your writing is stored and is not lost. The site will serve the ` +
    `previous version until the index catches up. ` +
    `The save already landed, so there is no need to write it again; saving the same text once more ` +
    `only rewrites the derived row, with no new revision, and repeats this failure while the fault lasts. ` +
    `Repair: ${repair}.`
  );
}

/**
 * Never reverts the commit on failure: the repo is the source and D1 is derived.
 * One retry only: a second failure is not transient, and the repair is a rebuild from the repo.
 * The recorder must not write to D1, the store that just failed; the caller passes KV.
 *
 * @param {{
 *   write: () => Promise<unknown>,
 *   recordDivergence: (facts: { slug: string, commitSha: string, error: string }) => Promise<unknown>,
 *   slug: string,
 *   commitSha: string,
 *   attempts?: number,
 *   subject?: string,
 *   repair?: string,
 * }} options
 * @returns {Promise<{ ok: true, attempts: number, retried: boolean }>}
 */
export async function convergeWithRetry({
  write,
  recordDivergence,
  slug,
  commitSha,
  attempts = 2,
  subject,
  repair,
}) {
  /** @type {unknown} */
  let last;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await write();
      return { ok: true, attempts: attempt, retried: attempt > 1 };
    } catch (error) {
      last = error;
    }
  }

  const message = divergenceMessage({ slug, commitSha, attempts, cause: last, subject, repair });

  try {
    await recordDivergence({
      slug,
      commitSha,
      error: last instanceof Error ? last.message : String(last ?? "unknown"),
    });
  } catch (recordError) {
    // Logged, never rethrown: the divergence error must still reach the operator.
    console.error(
      JSON.stringify({ alert: "divergence-record-failed", detail: errorMessage(recordError) }),
    );
  }

  const error = new Error(message);
  error.name = DIVERGENCE_ERROR_NAME;
  error.cause = last;
  return Promise.reject(error);
}
