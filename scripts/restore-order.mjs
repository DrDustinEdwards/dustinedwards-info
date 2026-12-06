// Prints the tables of this database parents first, derived from the migrations, so
// the restore steps in docs/RUNBOOK.md (4b) never rest on a hand-kept list.
// Usage: node scripts/restore-order.mjs [--reverse]   (--reverse: children first, for emptying)
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const DRIZZLE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "drizzle");

/** @returns {string[]} real tables, every table after the tables it references */
export function restoreOrder(dir = DRIZZLE) {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync(dir)
    .filter((n) => /^\d+.*\.sql$/.test(n))
    .sort()) {
    db.exec(readFileSync(path.join(dir, f), "utf8").replaceAll("--> statement-breakpoint", ""));
  }
  const tables = /** @type {{ name: string, sql: string }[]} */ (
    db
      .prepare(
        "select name, sql from sqlite_master where type = 'table' and name not like 'sqlite_%'",
      )
      .all()
  );
  // A virtual table and its shadow tables are rebuilt from their content, not restored.
  const virtual = tables.filter((t) => /create virtual table/i.test(t.sql)).map((t) => t.name);
  const real = tables
    .map((t) => t.name)
    .filter((n) => !virtual.includes(n) && !virtual.some((v) => n.startsWith(`${v}_`)));
  const parents = new Map(
    real.map((n) => [
      n,
      new Set(
        /** @type {{ table: string }[]} */ (db.prepare(`pragma foreign_key_list("${n}")`).all())
          .map((r) => r.table)
          .filter((t) => t !== n && real.includes(t)),
      ),
    ]),
  );
  const order = [];
  const left = new Set(real);
  while (left.size) {
    const ready = [...left]
      .filter((n) => [...(parents.get(n) ?? [])].every((p) => !left.has(p)))
      .sort();
    if (!ready.length) throw new Error(`foreign keys form a cycle among: ${[...left].join(", ")}`);
    for (const n of ready) {
      order.push(n);
      left.delete(n);
    }
  }
  return order;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const order = restoreOrder();
  console.log((process.argv.includes("--reverse") ? order.reverse() : order).join("\n"));
}
