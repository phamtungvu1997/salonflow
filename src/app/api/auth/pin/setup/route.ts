import { z } from "zod";

import { requireUser } from "@/server/auth";
import { getSql } from "@/server/db";
import { apiError } from "@/server/http";
import { setUserPin } from "@/server/pin";
import { BookingError } from "@/server/time";

const bodySchema = z.object({
  pin: z.string().regex(/^\d{4}$/),
});

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) throw new BookingError(422, "pin", "Die PIN hat vier Ziffern.");
    await setUserPin(getSql(), user.id, parsed.data.pin);
    return Response.json({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
