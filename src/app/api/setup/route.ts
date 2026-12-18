import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

import { getSql } from "@/server/db";
import { apiError } from "@/server/http";
import { hashPassword } from "@/server/password";
import { assertOwnerPassword, assertSetupOpen, assertSetupToken } from "@/server/setup-gate";
import { BookingError } from "@/server/time";

type MenuService = {
  name: string;
  durationMinutes: number;
  priceCents: number;
  bufferAfterMinutes?: number;
  category: string;
  resourceType?: string | null;
};

type MenuSalon = {
  id: string;
  name: string;
  city: string;
  bundesland: string;
  services?: MenuService[];
};

function loadMenu(): { salons: MenuSalon[] } {
  const file = path.join(process.cwd(), "config", "production-salons.json");
  return JSON.parse(readFileSync(file, "utf8")) as { salons: MenuSalon[] };
}

function slug(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

const bodySchema = z.object({
  email: z.string().trim().email().max(160),
  name: z.string().trim().min(2).max(80),
  password: z.string().min(12).max(200),
  token: z.string().optional(),
});

export async function GET() {
  try {
    const sql = getSql();
    const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM users`;
    return Response.json({ open: n === 0 });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new BookingError(422, "setup", "E-Mail, Name und ein Passwort mit mindestens 12 Zeichen sind nötig.");
    }
    assertOwnerPassword(parsed.data.password);
    const header = request.headers.get("x-setup-token");
    assertSetupToken(process.env, header || parsed.data.token || null);
    const menu = loadMenu();
    const sql = getSql();
    const email = parsed.data.email.toLowerCase();
    const userId = `user_${crypto.randomUUID()}`;
    await sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext('salonflow-setup'))`;
      const [{ n }] = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM users`;
      assertSetupOpen(n);
      for (const salon of menu.salons) {
        await tx`
          INSERT INTO salons (id, name, city, time_zone, holiday_region)
          VALUES (${salon.id}, ${salon.name}, ${salon.city}, 'Europe/Berlin', ${salon.bundesland})
          ON CONFLICT (id) DO UPDATE
          SET name = EXCLUDED.name,
              city = EXCLUDED.city,
              holiday_region = EXCLUDED.holiday_region
        `;
        for (const service of salon.services ?? []) {
          const existing = await tx<{ id: string }[]>`
            SELECT s.id
            FROM services s
            JOIN salon_services ss ON ss.service_id = s.id AND ss.salon_id = ${salon.id}
            WHERE lower(s.name) = lower(${service.name})
            LIMIT 1
          `;
          if (existing[0]) continue;
          const categoryId = `cat_${slug(service.category)}`;
          const serviceId = `svc_${slug(service.name)}`;
          await tx`
            INSERT INTO service_categories (id, name)
            VALUES (${categoryId}, ${service.category})
            ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name
          `;
          await tx`
            INSERT INTO services (id, category_id, name, active)
            VALUES (${serviceId}, ${categoryId}, ${service.name}, true)
            ON CONFLICT (id) DO UPDATE
            SET name = EXCLUDED.name, category_id = EXCLUDED.category_id, active = true
          `;
          await tx`
            INSERT INTO salon_services (
              salon_id, service_id, duration_minutes, price_cents, active,
              buffer_after_minutes, required_resource_type, online_bookable
            ) VALUES (
              ${salon.id}, ${serviceId}, ${service.durationMinutes}, ${service.priceCents}, true,
              ${service.bufferAfterMinutes ?? 0}, ${service.resourceType ?? null}, true
            )
            ON CONFLICT (salon_id, service_id) DO UPDATE
            SET duration_minutes = EXCLUDED.duration_minutes,
                price_cents = EXCLUDED.price_cents,
                active = true,
                buffer_after_minutes = EXCLUDED.buffer_after_minutes,
                required_resource_type = EXCLUDED.required_resource_type
          `;
        }
      }
      if (!menu.salons.length) {
        throw new BookingError(422, "salons", "Die Salons fehlen noch in der Datenbank.");
      }
      await tx`
        INSERT INTO users (id, email, display_name, status, password_hash, synthetic, must_rotate_password)
        VALUES (
          ${userId}, ${email}, ${parsed.data.name}, 'active', ${hashPassword(parsed.data.password)}, false, false
        )
      `;
      for (const salon of menu.salons) {
        await tx`
          INSERT INTO user_salon_roles (user_id, salon_id, role)
          VALUES (${userId}, ${salon.id}, 'owner')
          ON CONFLICT DO NOTHING
        `;
      }
    });
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
