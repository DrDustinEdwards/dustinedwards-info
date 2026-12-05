// The connection and the predicates more than one table module composes.
// Only `getDb` and `publiclyVisible` are re-exported from `~/db`.
import { PUBLISHED_STATUS } from "@drdustinedwards/site-helpers/search";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema";
import { posts } from "./schema";

export function getDb(env: Env) {
  return drizzle(env.DB, { schema: schema });
}

export type DB = ReturnType<typeof getDb>;

/** A post is public once published: Carrel holds a scheduled post until its time, so none waits here. */
export function publiclyVisible() {
  return eq(posts.status, PUBLISHED_STATUS);
}

export function isBlogPost() {
  return and(eq(posts.kind, "post"), publiclyVisible());
}
