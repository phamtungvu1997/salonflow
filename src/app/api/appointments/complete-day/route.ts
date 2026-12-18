import { z } from "zod";

import { assertSalon, canManageSalon, requireUser } from "@/server/auth";
import { completeOpenVisitsForDay } from "@/server/booking";
import { getSql } from "@/server/db";
import { apiError } from "@/server/http";
import { BookingError } from "@/server/time";

const bodySchema = z.object({
  salonId: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) throw new BookingError(422, "invalid", "Salon und Datum fehlen.");
    assertSalon(user, parsed.data.salonId);
    if (!canManageSalon(user, parsed.data.salonId)) {
      throw new BookingError(403, "forbidden", "Diese Rolle darf Termine nicht abschließen.");
    }
    const result = await completeOpenVisitsForDay(getSql(), user.id, parsed.data);
    return Response.json(result);
  } catch (error) {
    return apiError(error);
  }
}
