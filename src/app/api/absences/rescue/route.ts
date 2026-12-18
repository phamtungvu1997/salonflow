import { assertSalon, requireUser } from "@/server/auth";
import { listRescueColleagues } from "@/server/booking";
import { getSql } from "@/server/db";
import { apiError } from "@/server/http";
import { BookingError } from "@/server/time";

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    const url = new URL(request.url);
    const salonId = url.searchParams.get("salonId");
    const absenceId = url.searchParams.get("absenceId");
    if (!salonId || !absenceId) throw new BookingError(422, "invalid", "Salon und Abwesenheit fehlen.");
    assertSalon(user, salonId);
    return Response.json(await listRescueColleagues(getSql(), salonId, absenceId));
  } catch (error) {
    return apiError(error);
  }
}
