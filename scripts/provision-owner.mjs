import { randomBytes, scryptSync } from "node:crypto";
import postgres from "postgres";
import { parseArgs } from "node:util";
import { assertSyntheticSeedAllowed } from "./production-guard.mjs";
import { databaseUrl, startLocalPostgres } from "./postgres-local.mjs";

function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 32).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    name: { type: "string" },
    password: { type: "string" },
    salons: { type: "string", default: "salon_jeannie,salon_juliet,salon_heide" },
  },
});

const email = values.email ?? process.env.OWNER_EMAIL;
const name = values.name ?? process.env.OWNER_NAME ?? "Inhaberin";
const password = values.password ?? process.env.OWNER_PASSWORD;
if (!email || !password || password.length < 12 || password === "salonflow-dev") {
  console.error("Provide --email and a --password of at least 12 characters. Demo passwords are refused.");
  process.exit(1);
}
assertSyntheticSeedAllowed();

if (!process.env.DATABASE_URL) await startLocalPostgres();
const sql = postgres(process.env.DATABASE_URL ?? databaseUrl(), { max: 1 });
const userId = `user_${email.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 40)}`;
await sql`
  INSERT INTO users (id, email, display_name, status, password_hash, synthetic, must_rotate_password)
  VALUES (${userId}, ${email.toLowerCase()}, ${name}, 'active', ${hashPassword(password)}, false, false)
  ON CONFLICT (email) DO UPDATE
  SET display_name = EXCLUDED.display_name,
      password_hash = EXCLUDED.password_hash,
      synthetic = false,
      status = 'active'
`;
const [user] = await sql`SELECT id FROM users WHERE email = ${email.toLowerCase()}`;
for (const salonId of values.salons.split(",").map((item) => item.trim()).filter(Boolean)) {
  await sql`
    INSERT INTO user_salon_roles (user_id, salon_id, role)
    VALUES (${user.id}, ${salonId}, 'owner')
    ON CONFLICT DO NOTHING
  `;
}
await sql.end();
console.log(`Owner provisioned for ${email}`);
