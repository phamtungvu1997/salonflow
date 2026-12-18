/**
 * Static doctor for SalonFlow. node builtins only. Exits 1 on a violation.
 *
 * Scope: src, excluding *.test.ts, *.test.tsx, *.spec.ts, *.spec.tsx, and e2e.
 * Test files are excluded so `as any` in tests does not fail the build.
 * e2e lives outside src and is not scanned.
 *
 * Fails on:
 * - phantom runtime imports (package missing from dependencies, or only a devDependency)
 * - forbidden payment packages declared in package.json or package-lock.json
 * - `as any` and @ts-ignore
 * - TODO / FIXME
 * - empty catch blocks (a comment that explains the ignore is enough; a blank body fails)
 * - process.env names missing from .env.example (src plus scripts)
 * - a "use client" file importing postgres, node:fs, or @/server/db
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";

const ROOT = process.cwd();
const violations = [];
const builtins = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));

const EXCLUSION =
  "qa-doctor: scope is src, excluding *.test.ts, *.test.tsx, *.spec.ts, *.spec.tsx, and e2e";

function rel(file) {
  return path.relative(ROOT, file).replaceAll("\\", "/");
}

function fail(where, detail) {
  violations.push(`${where}: ${detail}`);
}

function excludedSource(fileRel) {
  if (fileRel === "e2e" || fileRel.startsWith("e2e/") || fileRel.includes("/e2e/")) return true;
  return /\.(?:test|spec)\.(?:ts|tsx)$/.test(fileRel);
}

function loadForbidden() {
  const guardPath = path.join(ROOT, "scripts", "ci-guardrails.mjs");
  if (!existsSync(guardPath)) {
    fail("scripts/ci-guardrails.mjs", "missing; cannot load FORBIDDEN_PACKAGES");
    return [];
  }
  const source = readFileSync(guardPath, "utf8");
  const match = source.match(/const FORBIDDEN_PACKAGES = \[([\s\S]*?)\];/);
  if (!match) {
    fail("scripts/ci-guardrails.mjs", "FORBIDDEN_PACKAGES list missing");
    return [];
  }
  return [...match[1].matchAll(/"([^"]+)"/g)].map((item) => item[1]);
}

function packageIsForbidden(name, tokens) {
  const slash = name.indexOf("/");
  const scope = name.startsWith("@") && slash > 0 ? name.slice(1, slash) : "";
  const base = name.startsWith("@") && slash > 0 ? name.slice(slash + 1) : name;
  return tokens.some(
    (token) => base === token || scope === token || base.startsWith(`${token}-`) || base.startsWith(`${token}.`),
  );
}

function addDeps(names, deps) {
  if (!deps || typeof deps !== "object") return;
  for (const [name, value] of Object.entries(deps)) {
    names.add(name);
    if (value && typeof value === "object") addDeps(names, value.dependencies);
  }
}

function collectNames(manifest) {
  const names = new Set();
  for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    addDeps(names, manifest[field]);
  }
  if (manifest.packages && typeof manifest.packages === "object") {
    for (const key of Object.keys(manifest.packages)) {
      if (!key) continue;
      const parts = key.split("node_modules/");
      const name = parts[parts.length - 1];
      if (name) names.add(name);
    }
  }
  return names;
}

function checkManifests(tokens) {
  for (const label of ["package.json", "package-lock.json"]) {
    const file = path.join(ROOT, label);
    if (!existsSync(file)) continue;
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      fail(label, `invalid JSON (${error instanceof Error ? error.message : "parse error"})`);
      continue;
    }
    for (const name of collectNames(manifest)) {
      if (packageIsForbidden(name, tokens)) fail(label, `forbidden package ${name}`);
    }
  }
}

function runtimeDependencyNames() {
  const file = path.join(ROOT, "package.json");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  const runtime = new Set();
  const devOnly = new Set();
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
    for (const name of Object.keys(manifest[field] ?? {})) runtime.add(name);
  }
  for (const name of Object.keys(manifest.devDependencies ?? {})) {
    if (!runtime.has(name)) devOnly.add(name);
  }
  return { runtime, devOnly };
}

function packageName(specifier) {
  if (!specifier || specifier.startsWith(".") || specifier.startsWith("@/")) return null;
  if (specifier.startsWith("node:") || builtins.has(specifier)) return null;
  if (specifier.startsWith("@")) {
    const [scope, name] = specifier.split("/");
    return name ? `${scope}/${name}` : null;
  }
  const base = specifier.split("/")[0];
  if (builtins.has(base)) return null;
  return base;
}

const CLIENT_IMPORT =
  /(?:import\s+[^"'`;]*from\s*|import\s*\(\s*|require\s*\(\s*)["'](postgres|node:fs(?:\/promises)?|fs|@\/server\/db)["']/g;

function isClient(source) {
  const head = source.split(/\r?\n/).slice(0, 20).join("\n");
  return /(^|\n)\s*["']use client["']/.test(head);
}

function importedPackages(source) {
  const names = new Set();
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) continue;
    if (/^\s*import\s+type\b/.test(line) || /^\s*export\s+type\b/.test(line)) continue;
    const pattern = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["']([^"']+)["']/g;
    for (const match of line.matchAll(pattern)) {
      const name = packageName(match[1]);
      if (name) names.add(name);
    }
  }
  return names;
}

function emptyCatchLines(source) {
  const lines = [];
  const re = /(^|[^\w.])catch\b/g;
  for (const match of source.matchAll(re)) {
    let i = match.index + match[1].length + "catch".length;
    while (i < source.length && /\s/.test(source[i])) i += 1;
    if (source[i] === "(") {
      let depth = 0;
      for (; i < source.length; i += 1) {
        if (source[i] === "(") depth += 1;
        else if (source[i] === ")") {
          depth -= 1;
          if (depth === 0) {
            i += 1;
            break;
          }
        }
      }
    }
    while (i < source.length && /\s/.test(source[i])) i += 1;
    if (source[i] !== "{") continue;
    const start = i + 1;
    let depth = 1;
    i += 1;
    while (i < source.length && depth > 0) {
      const char = source[i];
      if (char === "{") depth += 1;
      else if (char === "}") depth -= 1;
      i += 1;
    }
    const body = source.slice(start, i - 1).trim();
    if (!body) lines.push(source.slice(0, match.index).split(/\n/).length);
  }
  return lines;
}

function walk(dir, deps) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".next" || entry.name === "e2e") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, deps);
      continue;
    }
    if (!entry.isFile() || !/\.(?:ts|tsx)$/.test(entry.name)) continue;
    const where = rel(full);
    if (excludedSource(where)) continue;
    const text = readFileSync(full, "utf8");
    const lines = text.split(/\r?\n/);
    lines.forEach((line, index) => {
      if (/\bas\s+any\b/.test(line)) fail(`${where}:${index + 1}`, "as any");
      if (/@ts-ignore\b/.test(line)) fail(`${where}:${index + 1}`, "@ts-ignore");
      if (/\b(?:TODO|FIXME)\b/.test(line)) fail(`${where}:${index + 1}`, "TODO/FIXME");
    });
    for (const line of emptyCatchLines(text)) fail(`${where}:${line}`, "empty catch");
    for (const name of importedPackages(text)) {
      if (deps.runtime.has(name)) continue;
      if (deps.devOnly.has(name)) fail(where, `phantom runtime dependency ${name} (devDependency only)`);
      else fail(where, `phantom runtime dependency ${name} (not declared)`);
    }
    if (!isClient(text)) continue;
    CLIENT_IMPORT.lastIndex = 0;
    for (const match of text.matchAll(CLIENT_IMPORT)) {
      const line = text.slice(0, match.index ?? 0).split(/\r?\n/).length;
      fail(`${where}:${line}`, `client import ${match[1]}`);
    }
  }
}

function exampleDeclares(example, name) {
  const pattern = new RegExp(`(^|\\n)\\s*#?\\s*${name}\\s*=`, "m");
  return pattern.test(example);
}

function collectEnvFiles(dir, acc) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".next" || entry.name === "e2e") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectEnvFiles(full, acc);
      continue;
    }
    if (!/\.(?:ts|tsx|mjs|js|cjs)$/.test(entry.name)) continue;
    const where = rel(full);
    if (excludedSource(where)) continue;
    acc.push(full);
  }
}

function checkEnv() {
  const examplePath = path.join(ROOT, ".env.example");
  if (!existsSync(examplePath)) {
    fail(".env.example", "missing");
    return;
  }
  const example = readFileSync(examplePath, "utf8");
  const files = [];
  collectEnvFiles(path.join(ROOT, "src"), files);
  collectEnvFiles(path.join(ROOT, "scripts"), files);
  const seen = new Set();
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const where = rel(file);
    for (const match of text.matchAll(/process\.env(?:\.([A-Z][A-Z0-9_]*)|\[["']([A-Z][A-Z0-9_]*)["']\])/g)) {
      const name = match[1] || match[2];
      if (!name || seen.has(name)) continue;
      seen.add(name);
      if (!exampleDeclares(example, name)) fail(where, `process.env.${name} missing from .env.example`);
    }
  }
}

console.log(EXCLUSION);
const tokens = loadForbidden();
checkManifests(tokens);
function scanMobileApp(packageTokens) {
  const dir = path.join(ROOT, "apps", "mobile");
  if (!existsSync(dir)) return;
  const manifestPath = path.join(dir, "package.json");
  if (existsSync(manifestPath)) {
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch (error) {
      fail("apps/mobile/package.json", `invalid JSON (${error instanceof Error ? error.message : "parse error"})`);
      manifest = null;
    }
    if (manifest) {
      for (const name of collectNames(manifest)) {
        if (packageIsForbidden(name, packageTokens)) fail("apps/mobile/package.json", `forbidden package ${name}`);
      }
    }
  }
  const visit = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".expo") continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        visit(full);
        continue;
      }
      if (!entry.isFile() || !/\.(?:ts|tsx)$/.test(entry.name)) continue;
      const text = readFileSync(full, "utf8");
      const where = rel(full);
      const lines = text.split(/\r?\n/);
      lines.forEach((line, index) => {
        if (/\bas\s+any\b/.test(line)) fail(`${where}:${index + 1}`, "as any");
        if (/@ts-ignore\b/.test(line)) fail(`${where}:${index + 1}`, "@ts-ignore");
        if (/\b(?:TODO|FIXME)\b/.test(line)) fail(`${where}:${index + 1}`, "TODO/FIXME");
      });
      for (const line of emptyCatchLines(text)) fail(`${where}:${line}`, "empty catch");
    }
  };
  visit(dir);
}

walk(path.join(ROOT, "src"), runtimeDependencyNames());
checkEnv();
scanMobileApp(tokens);

if (violations.length > 0) {
  console.error(`qa-doctor: failed (${violations.length})`);
  for (const violation of violations) console.error(`- ${violation}`);
  process.exit(1);
}

console.log("qa-doctor: passed");
