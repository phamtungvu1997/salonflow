/**
 * Architecture guardrails for SalonFlow.
 * Uses node:fs and node:path only. Exits 1 on a violation.
 *
 * The scheduling engine is src/server/booking.ts (postgres.js tagged SQL,
 * GiST resource_allocations, appointment_holds checks). Template paths such
 * as src/lib/scheduling do not exist in this repo.
 *
 * This repo's group and line-item tables are booking_groups and
 * appointment_services. group_bookings and appointment_items are kept so a
 * template-shaped bypass still fails.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const GUARD_REL = "scripts/ci-guardrails.mjs";

const IGNORE_DIRS = new Set([
  ".git",
  ".next",
  ".vercel",
  ".cursor",
  "node_modules",
  "dist",
  "build",
  "coverage",
  "playwright-report",
  "test-results",
  ".pgdata",
  "backups",
]);

const SCAN_EXT = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".sql",
  ".json",
  ".md",
  ".yml",
  ".yaml",
  ".css",
  ".html",
  ".txt",
  ".example",
]);

/** Booking writes stay in the scheduling engine. Loyalty stamps share that transaction. */
const SCHEDULING_ENGINE_ALLOWLIST = ["src/server/booking.ts", "src/server/loyalty.ts"];

/**
 * Tables a booking write must not touch outside the engine.
 * appointment_services, booking_groups, and resource_allocations are the
 * live names; appointment_items and group_bookings are the template names.
 */
const PROTECTED_TABLES = [
  "appointments",
  "appointment_holds",
  "appointment_items",
  "appointment_services",
  "group_bookings",
  "booking_groups",
  "resource_allocations",
  "resource_unit_allocations",
  "loyalty_cards",
  "loyalty_rewards",
  "loyalty_ledger",
  "loyalty_daily_stamp_claims",
  "apple_wallet_registrations",
];

const PROTECTED_IDENTIFIERS = [
  ...PROTECTED_TABLES,
  "appointmentHolds",
  "appointmentItems",
  "appointmentServices",
  "groupBookings",
  "bookingGroups",
  "resourceAllocations",
  "resourceUnitAllocations",
  "loyaltyCards",
  "loyaltyRewards",
  "loyaltyLedger",
  "loyaltyDailyStampClaims",
];

const FORBIDDEN_PACKAGES = [
  "stripe",
  "sumup",
  "adyen",
  "mollie",
  "paypal",
  "braintree",
  "klarna",
  "fiskaly",
  "efsta",
  "datev",
  "lexoffice",
  "sevdesk",
  "react-native-iap",
  "react-native-purchases",
];

const FISCAL_SOURCE = [
  { label: "stripe", re: /\bstripe\b/gi },
  { label: "sumup", re: /\bsumup\b/gi },
  { label: "adyen", re: /\badyen\b/gi },
  { label: "mollie", re: /\bmollie\b/gi },
  { label: "paypal", re: /\bpaypal\b/gi },
  { label: "braintree", re: /\bbraintree\b/gi },
  { label: "klarna", re: /\bklarna\b/gi },
  { label: "fiskaly", re: /\bfiskaly\b/gi },
  { label: "efsta", re: /\befsta\b/gi },
  { label: "datev", re: /\bdatev\b/gi },
  { label: "lexoffice", re: /\blexoffice\b/gi },
  { label: "sevdesk", re: /\bsevdesk\b/gi },
  { label: "kassensichv", re: /\bkassensichv\b/gi },
  { label: "tse", re: /\btse\b/gi },
  { label: "kassenbuch", re: /\bkassenbuch\b/gi },
  { label: "z-bon", re: /\bz-bon\b/gi },
  { label: "tagesabschluss kasse", re: /tagesabschluss\s+kasse/gi },
];

/** Lowercase "stripe" in prose is the visual bar, not the payment SDK. */
const FISCAL_MARKDOWN = FISCAL_SOURCE.filter((item) => item.label !== "stripe").concat([
  { label: "Stripe", re: /\bStripe\b/g },
  { label: "PayPal", re: /\bPayPal\b/g },
]);

const DEMO_LEAKS = [
  { label: "Klara Beispiel", re: /Klara Beispiel/g },
  { label: "demo password salonflow-dev", re: /salonflow-dev/g },
  { label: "demo password SalonFlow!2026", re: /SalonFlow!2026/g },
  {
    label: "@example.com reception login",
    re: /\b(?:empfang|rezeption|reception)(?:\.[a-z0-9._-]+)?@[a-z0-9.-]*example\.com\b/gi,
  },
  {
    label: "reception login @salonflow.example",
    re: /\b(?:empfang|rezeption|reception)(?:\.[a-z0-9._-]+)?@salonflow\.example\b/gi,
  },
];

const PRODUCTION_BOOT_SCRIPTS = [
  "build",
  "start",
  "postbuild",
  "prestart",
  "vercel-build",
  "deploy",
  "migrate:prod",
];

const violations = [];

function rel(file) {
  return path.relative(ROOT, file).replaceAll("\\", "/");
}

function fail(kind, where, detail) {
  violations.push(`${kind} ${where}: ${detail}`);
}

function lineAt(source, index) {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

/**
 * Drop JS comments and SQL `--` comments inside template literals.
 * Newlines stay so reported lines match the file.
 */
function stripComments(source) {
  let out = "";
  let i = 0;
  const stack = [{ type: "code", brace: 0 }];
  while (i < source.length) {
    const c = source[i];
    const d = source[i + 1];
    const top = stack[stack.length - 1];

    if (top.type === "line") {
      if (c === "\n") {
        stack.pop();
        out += "\n";
      } else out += " ";
      i += 1;
      continue;
    }
    if (top.type === "block") {
      if (c === "*" && d === "/") {
        stack.pop();
        out += "  ";
        i += 2;
        continue;
      }
      out += c === "\n" ? "\n" : " ";
      i += 1;
      continue;
    }
    if (top.type === "sq" || top.type === "dq") {
      out += c;
      if (c === "\\") {
        if (i + 1 < source.length) {
          out += source[i + 1];
          i += 2;
          continue;
        }
      } else if ((top.type === "sq" && c === "'") || (top.type === "dq" && c === '"')) {
        stack.pop();
      }
      i += 1;
      continue;
    }
    if (top.type === "tmpl") {
      if (c === "\\") {
        out += c;
        if (i + 1 < source.length) out += source[i + 1];
        i += 2;
        continue;
      }
      if (c === "`") {
        stack.pop();
        out += c;
        i += 1;
        continue;
      }
      if (c === "$" && d === "{") {
        stack.push({ type: "code", brace: 0 });
        out += "${";
        i += 2;
        continue;
      }
      const prev = out[out.length - 1];
      if (c === "-" && d === "-" && (prev === "\n" || prev === " " || prev === "\t" || prev === "`")) {
        out += "  ";
        i += 2;
        while (i < source.length && source[i] !== "\n") {
          out += " ";
          i += 1;
        }
        continue;
      }
      out += c;
      i += 1;
      continue;
    }

    if (c === "/" && d === "/") {
      stack.push({ type: "line", brace: 0 });
      out += "  ";
      i += 2;
      continue;
    }
    if (c === "/" && d === "*") {
      stack.push({ type: "block", brace: 0 });
      out += "  ";
      i += 2;
      continue;
    }
    if (c === "'") {
      stack.push({ type: "sq", brace: 0 });
      out += c;
      i += 1;
      continue;
    }
    if (c === '"') {
      stack.push({ type: "dq", brace: 0 });
      out += c;
      i += 1;
      continue;
    }
    if (c === "`") {
      stack.push({ type: "tmpl", brace: 0 });
      out += c;
      i += 1;
      continue;
    }
    if (c === "{") top.brace += 1;
    if (c === "}") {
      if (top.brace === 0 && stack.length > 1) {
        stack.pop();
        out += "}";
        i += 1;
        continue;
      }
      top.brace -= 1;
    }
    out += c;
    i += 1;
  }
  return out;
}

function stripSqlComments(source) {
  let out = "";
  let i = 0;
  let state = "code";
  while (i < source.length) {
    const c = source[i];
    const d = source[i + 1];
    if (state === "line") {
      if (c === "\n") {
        state = "code";
        out += "\n";
      } else out += " ";
      i += 1;
      continue;
    }
    if (state === "block") {
      if (c === "*" && d === "/") {
        state = "code";
        out += "  ";
        i += 2;
        continue;
      }
      out += c === "\n" ? "\n" : " ";
      i += 1;
      continue;
    }
    if (c === "-" && d === "-") {
      state = "line";
      out += "  ";
      i += 2;
      continue;
    }
    if (c === "/" && d === "*") {
      state = "block";
      out += "  ";
      i += 2;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

function readText(file) {
  const buf = readFileSync(file);
  if (buf.includes(0)) return null;
  return buf.toString("utf8");
}

function shouldScanFile(name) {
  if (name === ".env" || name.startsWith(".env.")) return true;
  return SCAN_EXT.has(path.extname(name));
}

function isDocs(relPath) {
  return relPath === "README.md" || relPath.startsWith("docs/");
}

function isTest(relPath) {
  return (
    relPath.startsWith("e2e/") ||
    relPath.includes("/__tests__/") ||
    /\.(?:test|spec)\.(?:tsx?|jsx?|mjs|cjs)$/.test(relPath)
  );
}

function isSeedPath(relPath) {
  return /^scripts\/seed(?:[-_].+)?\.(?:mjs|cjs|js|ts)$/.test(relPath);
}

function isSchedulingExempt(relPath) {
  return SCHEDULING_ENGINE_ALLOWLIST.includes(relPath) || isSeedPath(relPath) || isDocs(relPath) || isTest(relPath);
}

function isDemoExempt(relPath) {
  return relPath === GUARD_REL || isSeedPath(relPath) || isDocs(relPath) || isTest(relPath);
}

function isNegatedProhibition(line) {
  return /\b(no|not|without|ohne|nicht|kein|keine|never|forbidden|out of scope)\b/i.test(line);
}

function packageIsForbidden(name) {
  const scoped = name.startsWith("@");
  const slash = name.indexOf("/");
  const scope = scoped && slash > 0 ? name.slice(1, slash) : "";
  const base = scoped && slash > 0 ? name.slice(slash + 1) : name;
  return FORBIDDEN_PACKAGES.some(
    (token) => base === token || scope === token || base.startsWith(`${token}-`) || base.startsWith(`${token}.`),
  );
}

function collectPackageNames(manifest) {
  const names = new Set();
  const addDeps = (deps) => {
    if (!deps || typeof deps !== "object") return;
    for (const [name, value] of Object.entries(deps)) {
      names.add(name);
      if (value && typeof value === "object") addDeps(value.dependencies);
    }
  };
  for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    addDeps(manifest[field]);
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

function checkManifest(file, label) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    fail("manifest", label, `invalid JSON (${error instanceof Error ? error.message : "parse error"})`);
    return;
  }
  for (const name of collectPackageNames(manifest)) {
    if (packageIsForbidden(name)) {
      fail("fiscal", label, `forbidden package ${name}`);
    }
  }
}

function hasDirectProductionAbort(source) {
  const checksEnv =
    /(?:process\.env\.|env\.)?NODE_ENV\s*===?\s*["']production["']/.test(source) ||
    /(?:process\.env\.|env\.)?SALONFLOW_ENV\s*===?\s*["']production["']/.test(source);
  const aborts = /process\.exit\s*\(\s*1\s*\)/.test(source) || /\bthrow\b/.test(source);
  return checksEnv && aborts;
}

function resolveSpecifier(fromFile, spec) {
  if (!spec.startsWith(".")) return null;
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [base, `${base}.mjs`, `${base}.js`, `${base}.cjs`, `${base}.ts`];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

function seedHelperAborts(file, source) {
  if (!/\bassertSyntheticSeedAllowed\s*\(/.test(source)) return false;
  const match = source.match(
    /import\s*\{[^}]*\bassertSyntheticSeedAllowed\b[^}]*\}\s*from\s*["']([^"']+)["']/,
  );
  if (!match) return hasDirectProductionAbort(source);
  const helper = resolveSpecifier(file, match[1]);
  if (!helper) return false;
  const helperText = readText(helper);
  if (helperText == null) return false;
  return hasDirectProductionAbort(stripComments(helperText));
}

function isSeedEntrypoint(relPath) {
  return isSeedPath(relPath);
}

function commandInvokesSeed(command, scripts, seen = new Set()) {
  if (/\bseed(?:-demo)?\b/.test(command) || /scripts\/seed/.test(command)) return true;
  for (const match of command.matchAll(/(?:npm run|npm)\s+([^\s&|]+)/g)) {
    const name = match[1];
    if (seen.has(name)) continue;
    seen.add(name);
    const next = scripts[name];
    if (typeof next === "string" && commandInvokesSeed(next, scripts, seen)) return true;
  }
  return false;
}

const tableAlt = PROTECTED_TABLES.join("|");
const identAlt = PROTECTED_IDENTIFIERS.join("|");
const SQL_DML = new RegExp(
  `\\b(?:INSERT\\s+INTO|UPDATE|DELETE\\s+FROM)\\s+(?:ONLY\\s+)?(?:public\\.)?(?:${tableAlt})\\b`,
  "gi",
);
const DRIZZLE_DML = new RegExp(
  `\\.(?:insert|update|delete)\\s*\\(\\s*(?:[A-Za-z_$][\\w$]*\\.)?(?:${identAlt})\\b`,
  "gi",
);
const KYSELY_DML = new RegExp(
  `\\.(?:insertInto|updateTable|deleteFrom)\\s*\\(\\s*["'\`](?:${tableAlt})["'\`]`,
  "gi",
);
const PRISMA_DML = new RegExp(
  `\\bprisma\\.(?:appointment|appointments|appointmentHold|appointmentHolds|appointmentItem|appointmentItems|groupBooking|groupBookings)\\.(?:create|createMany|update|updateMany|delete|deleteMany|upsert)\\b`,
  "gi",
);

function scanScheduling(relPath, source) {
  if (isSchedulingExempt(relPath)) return;
  for (const pattern of [SQL_DML, DRIZZLE_DML, KYSELY_DML, PRISMA_DML]) {
    pattern.lastIndex = 0;
    for (const match of source.matchAll(pattern)) {
      const statement = match[0].replace(/\s+/g, " ");
      if (relPath.startsWith("src/lib/wallet/") && /apple_wallet_registrations/i.test(statement)) {
        continue;
      }
      const line = lineAt(source, match.index ?? 0);
      fail(
        "scheduling",
        `${relPath}:${line}`,
        `direct ${match[0].replace(/\s+/g, " ")} outside ${SCHEDULING_ENGINE_ALLOWLIST.join(", ")}`,
      );
    }
  }
}

function scanFiscal(relPath, source, originalLines) {
  if (relPath === GUARD_REL) return;
  const patterns = relPath.endsWith(".md") ? FISCAL_MARKDOWN : FISCAL_SOURCE;
  for (const { label, re } of patterns) {
    re.lastIndex = 0;
    for (const match of source.matchAll(re)) {
      const line = lineAt(source, match.index ?? 0);
      const original = originalLines[line - 1] ?? "";
      if (relPath.endsWith(".md") && isNegatedProhibition(original)) continue;
      fail("fiscal", `${relPath}:${line}`, label);
    }
  }
}

function isDemoPasswordRejection(line) {
  return (
    /===?\s*["']salonflow-dev["']/.test(line) &&
    !/\?\?\s*["']salonflow-dev["']/.test(line) &&
    !/\b(?:const|let|var)\b[^;\n]*=\s*["']salonflow-dev["']/.test(line)
  );
}

function scanDemo(relPath, source, originalLines) {
  if (isDemoExempt(relPath)) return;
  for (const { label, re } of DEMO_LEAKS) {
    re.lastIndex = 0;
    for (const match of source.matchAll(re)) {
      const line = lineAt(source, match.index ?? 0);
      const original = originalLines[line - 1] ?? "";
      if (label.startsWith("demo password") && isDemoPasswordRejection(original)) continue;
      fail("demo", `${relPath}:${line}`, label);
    }
  }
}

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    if (!entry.isFile() || !shouldScanFile(entry.name)) continue;
    const relPath = rel(full);
    if (relPath === "package-lock.json" || relPath === "package.json") continue;
    let text;
    try {
      if (statSync(full).size > 2_000_000) continue;
      text = readText(full);
    } catch {
      continue;
    }
    if (text == null) continue;
    const stripped = relPath.endsWith(".sql") ? stripSqlComments(text) : stripComments(text);
    const originalLines = text.split(/\r?\n/);
    scanFiscal(relPath, stripped, originalLines);
    scanScheduling(relPath, stripped);
    scanDemo(relPath, stripped, originalLines);
    if (isSeedEntrypoint(relPath)) {
      if (!hasDirectProductionAbort(stripped) && !seedHelperAborts(full, stripped)) {
        fail(
          "seed",
          relPath,
          "seed entrypoint has no production abort (NODE_ENV or SALONFLOW_ENV === production and process.exit(1) or throw, or assertSyntheticSeedAllowed() whose helper does)",
        );
      }
    }
  }
}

function checkBootScripts() {
  const file = path.join(ROOT, "package.json");
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    fail("manifest", "package.json", `invalid JSON (${error instanceof Error ? error.message : "parse error"})`);
    return;
  }
  const scripts = manifest.scripts ?? {};
  for (const name of PRODUCTION_BOOT_SCRIPTS) {
    const command = scripts[name];
    if (typeof command !== "string") continue;
    if (commandInvokesSeed(command, scripts)) {
      fail("boot", `package.json scripts.${name}`, "production boot script invokes seed");
    }
  }
}

function scanMobileQuality() {
  const mobileRoot = path.join(ROOT, "apps", "mobile");
  if (!existsSync(mobileRoot)) return;
  const manifestPath = path.join(mobileRoot, "package.json");
  if (existsSync(manifestPath)) checkManifest(manifestPath, "apps/mobile/package.json");
  const lockPath = path.join(mobileRoot, "package-lock.json");
  if (existsSync(lockPath)) checkManifest(lockPath, "apps/mobile/package-lock.json");
  const walkMobile = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (IGNORE_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walkMobile(full);
        continue;
      }
      if (!entry.isFile() || !/\.(?:ts|tsx|js|jsx|mjs|json)$/.test(entry.name)) continue;
      const text = readText(full);
      if (text == null) continue;
      const relPath = rel(full);
      const lines = text.split(/\r?\n/);
      lines.forEach((line, index) => {
        if (/\bas\s+any\b/.test(line)) fail("mobile", `${relPath}:${index + 1}`, "as any");
        if (/\bTODO\b/.test(line)) fail("mobile", `${relPath}:${index + 1}`, "TODO");
        if (/catch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(line)) {
          fail("mobile", `${relPath}:${index + 1}`, "empty catch");
        }
      });
      if (/catch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(text)) {
        const match = /catch\s*(?:\([^)]*\))?\s*\{\s*\}/.exec(text);
        if (match) fail("mobile", `${relPath}:${lineAt(text, match.index ?? 0)}`, "empty catch");
      }
    }
  };
  walkMobile(mobileRoot);
}

checkManifest(path.join(ROOT, "package.json"), "package.json");
const lockfile = path.join(ROOT, "package-lock.json");
if (existsSync(lockfile)) checkManifest(lockfile, "package-lock.json");
walk(ROOT);
checkBootScripts();
scanMobileQuality();

if (violations.length > 0) {
  console.error(`ci-guardrails: failed (${violations.length})`);
  for (const violation of violations) console.error(`- ${violation}`);
  process.exit(1);
}

console.log("ci-guardrails: passed");
console.log(`scheduling engine: ${SCHEDULING_ENGINE_ALLOWLIST.join(", ")}`);
