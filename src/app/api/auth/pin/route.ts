import { cookies } from "next/headers";
import { z } from "zod";

import { SESSION_COOKIE } from "@/server/auth";
import { getSql } from "@/server/db";
import { apiError } from "@/server/http";
import { hashToken, newSessionToken } from "@/server/password";
import { loginWithPin } from "@/server/pin";
import { isProductionRuntime } from "@/server/production";
import { BookingError } from "@/server/time";

const bodySchema = z.object({
  email: z.string().email(),
  pin: z.string().regex(/^\d{4}$/),
});

export async function POST(request: Request) {
  try {
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new BookingError(422, "pin", "Die PIN hat vier Ziffern.");
    }
    const sql = getSql();
    const user = await loginWithPin(sql, parsed.data.email, parsed.data.pin);
    if (isProductionRuntime() && user.synthetic) {
      throw new BookingError(401, "auth", "Dieses Demokonto ist in der Produktion gesperrt.");
    }
    const token = newSessionToken();
    const expires = new Date(Date.now() + 12 * 60 * 60 * 1000);
    await sql`
      INSERT INTO sessions (token_hash, user_id, expires_at)
      VALUES (${hashToken(token)}, ${user.id}, ${expires})
    `;
    const jar = await cookies();
    jar.set(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.VERCEL === "1" || process.env.SALONFLOW_SECURE_COOKIES === "1",
      path: "/",
      expires,
    });
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
