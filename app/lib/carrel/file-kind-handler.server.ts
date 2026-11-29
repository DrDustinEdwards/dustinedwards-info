// A Carrel content kind that is one repository file per item with no draft state (phages, roster cohorts): an
// item is public when it is saved, so saving and publishing are the same write and unpublishing is refused.
// Every write is the kind's own save, the one path its file reaches the repository by: it validates as CI does,
// commits, writes D1 and purges, so the item is live on the next request with no deploy. There is no editor in
// the site's admin for these kinds and no operator save tool.

import { RefusedError, VersionConflictError } from "@dustinedwards/site-api";
import type { ContentSummary, WriteResult } from "@dustinedwards/site-api";

import type { ContentKindHandler } from "~/lib/carrel/content-kinds.server";
import { asSiteApiError, fileForSave } from "~/lib/carrel/errors.server";
import type { Actor } from "~/lib/editor/publish-policy.mjs";
import { fileRevisions, fileRevisionSource, readFile } from "~/lib/source/store.server";

export interface FileKind {
  kind: string;
  /** A slug that fails this owns no file, so a read of it is a missing id and never a path to read. */
  slug: RegExp;
  /** The refusal for a slug that fails `slug`. */
  badSlug: (slug: string) => string;
  /** The refusal for an unpublish. */
  noDraft: string;
  file: (slug: string) => string;
  /** Where the item is shown: these kinds have no page of their own. */
  shownAt: (slug: string) => string;
  title: (slug: string, name: string | undefined) => string;
  rows: (env: Env) => Promise<Array<{ slug: string; name?: string; syncedAt: Date }>>;
  row: (env: Env, slug: string) => Promise<{ name?: string; synced_at: number } | null>;
  save: (
    env: Env,
    options: {
      slug: string;
      raw: string;
      expectedBlobSha?: string;
      isNew: boolean;
      actor: Actor;
    },
  ) => Promise<{ sourceBlobSha: string }>;
}

export function fileKindHandler(env: Env, spec: FileKind): ContentKindHandler {
  const { kind } = spec;
  const owns = (slug: string) => spec.slug.test(slug);

  async function write(
    slug: string,
    changeId: string,
    raw: string,
    expectedVersion: string | null,
  ): Promise<WriteResult> {
    try {
      const saved = await spec.save(env, {
        slug,
        raw,
        expectedBlobSha: expectedVersion ?? undefined,
        isNew: expectedVersion === null,
        actor: { kind: "carrel", changeId },
      });
      return { id: slug, version: saved.sourceBlobSha, status: "published", changeId };
    } catch (error) {
      // An invalid file carries every message the validator gave; asSiteApiError passes them on.
      return asSiteApiError(env, error, spec.file(slug));
    }
  }

  return {
    kind,

    async list() {
      const summaries: ContentSummary[] = (await spec.rows(env)).map((row) => ({
        id: row.slug,
        kind,
        title: spec.title(row.slug, row.name),
        status: "published",
        path: spec.shownAt(row.slug),
        publishAt: null,
        publishedAt: null,
        updatedAt: row.syncedAt.toISOString(),
      }));
      return summaries;
    },

    async get(slug) {
      if (!owns(slug)) return null;
      const file = await readFile(env, spec.file(slug));
      if (!file) return null;
      const row = await spec.row(env, slug);
      return {
        id: slug,
        kind,
        title: spec.title(slug, row?.name),
        status: "published",
        path: spec.shownAt(slug),
        publishAt: null,
        publishedAt: null,
        updatedAt: row ? new Date(row.synced_at * 1000).toISOString() : null,
        format: "markdown",
        source: file.content,
        version: file.sha,
      };
    },

    // Creates an item (no version) or edits one (its version), as every kind does; either way it is public.
    async saveDraft(slug, input) {
      if (!owns(slug)) throw new RefusedError(spec.badSlug(slug));
      await fileForSave(env, spec.file(slug), input.expectedVersion);
      return write(slug, input.changeId, input.source, input.expectedVersion);
    },

    async publish(slug, input) {
      if (!owns(slug)) throw new RefusedError(spec.badSlug(slug));
      // Read even when source is sent: a version for an id that does not exist is a conflict.
      const file = await readFile(env, spec.file(slug));
      if (!file) throw new VersionConflictError(null);
      return write(slug, input.changeId, input.source ?? file.content, input.expectedVersion);
    },

    async unpublish() {
      throw new RefusedError(spec.noDraft);
    },

    revisions(slug) {
      return fileRevisions(env, owns(slug) ? spec.file(slug) : null);
    },

    revisionSource(slug, version) {
      return fileRevisionSource(env, owns(slug) ? spec.file(slug) : null, version);
    },
  };
}
