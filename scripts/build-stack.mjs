import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { surfaceOf, unhandledBindingKinds } from "./lib/wrangler-surface.mjs";
import { isMain, parseJsonc } from "@dustinedwards/devkit/node";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const EXAMPLE_CONFIG = join(root, "wrangler.jsonc.example");
const NOTES_PATH = join(root, "content", "stack-notes.json");
const STACK_PATH = join(root, "content", "generated", "stack.json");

/** @param {any} pkg */
function runtimeVersions(pkg) {
  return Object.entries(pkg.dependencies ?? {})
    .map(([name, range]) => ({ name, range: String(range) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** @param {string} migrationsDir */
function migrationFiles(migrationsDir) {
  return readdirSync(join(root, migrationsDir))
    .filter((f) => f.endsWith(".sql"))
    .sort();
}

const RUNNERS = new Set(["check:all", "check:ci", "check:changed"]);

/**
 * One definition, imported by `check-all.mjs`: a hardcoded list is how the next gate gets forgotten.
 *
 * @param {any} pkg
 */
export function gateNames(pkg) {
  // Zero gates is a package.json that failed to read, and every runner would pass on it.
  const names = Object.keys(pkg?.scripts ?? {})
    .filter((name) => name.startsWith("check:") && !RUNNERS.has(name))
    .sort();
  if (names.length === 0) {
    throw new Error("package.json declares no check: gates, so there is nothing to run or list");
  }
  return names;
}

/** @param {unknown} value */
function serialize(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function buildStack() {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const config = /** @type {any} */ (parseJsonc(readFileSync(EXAMPLE_CONFIG, "utf8")));
  const notes = JSON.parse(readFileSync(NOTES_PATH, "utf8"));

  // A binding kind no reader knows would be left off the colophon without a word.
  const unhandled = unhandledBindingKinds(config);
  if (unhandled.length > 0) {
    throw new Error(
      `${EXAMPLE_CONFIG} declares binding kind(s) no reader in wrangler-surface.mjs handles: ${unhandled.join(", ")}`,
    );
  }
  const surface = surfaceOf(config);
  const bindings = [...surface.entries()]
    .map(([id, settings]) => {
      const [kind, name] = id.split(":");
      const what = notes.bindings?.[id]?.what;
      const whyLoadBearing = notes.bindings?.[id]?.whyLoadBearing;
      // A binding without its note would publish a colophon row that says nothing.
      if (!what || !whyLoadBearing) {
        throw new Error(`${NOTES_PATH} has no what or whyLoadBearing for binding ${id}`);
      }
      return { id, kind, name, settings, what, whyLoadBearing };
    })
    .sort((a, b) => a.id.localeCompare(b.id));

  const d1 = config.d1_databases?.[0];
  if (typeof d1?.migrations_dir !== "string" || !d1.migrations_dir) {
    throw new Error("wrangler.jsonc.example names no migrations_dir for its D1 database");
  }
  // Defaulted to [], a missing list published "nothing was turned down" on the colophon.
  if (!Array.isArray(notes.notAdopted)) {
    throw new Error(`${NOTES_PATH} carries no notAdopted array`);
  }

  return {
    /** Bumped when the shape changes, so a consumer of an older shape fails loudly. */
    version: 1,
    runtime: {
      compatibilityDate: config.compatibility_date,
      compatibilityFlags: config.compatibility_flags ?? [],
      nodeVersion: readFileSync(join(root, ".nvmrc"), "utf8").trim(),
    },
    bindings,
    dependencies: runtimeVersions(pkg),
    migrations: migrationFiles(d1.migrations_dir),
    gates: gateNames(pkg),
    notAdopted: notes.notAdopted,
  };
}

if (isMain(import.meta.url)) {
  const stack = buildStack();
  writeFileSync(STACK_PATH, serialize(stack), "utf8");
  console.log(
    `build:stack wrote content/generated/stack.json ` +
      `(${stack.bindings.length} binding(s), ${stack.dependencies.length} dependency(ies), ` +
      `${stack.migrations.length} migration(s), ${stack.gates.length} gate(s))`,
  );
}
