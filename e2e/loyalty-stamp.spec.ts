import { expect, test } from "@playwright/test";

function berlinToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function addDays(date: string, days: number) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

test("Papierstempel, Abschluss und +3 Wochen zeigen den Treue-Bonus", async ({ page }) => {
  const login = await page.request.post("/api/auth/login", {
    data: { email: "empfang.jeannie@salonflow.example", password: "salonflow-dev" },
  });
  expect(login.ok()).toBe(true);

  const today = berlinToday();
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Berlin", weekday: "short" }).format(new Date());
  const staffId = weekday === "Sun" ? "staff_emma" : "staff_anna";
  const start = weekday === "Sun" ? "14:00" : "18:00";
  const customer = await page.request.post("/api/customers", {
    data: { salonId: "salon_jeannie", displayName: "Paula Treue" },
  });
  expect(customer.ok()).toBe(true);
  const { customerId } = (await customer.json()) as { customerId: string };
  const booked = await page.request.post("/api/appointments", {
    data: {
      salonId: "salon_jeannie",
      staffId,
      customerId,
      serviceId: "svc_mani",
      date: today,
      start,
    },
  });
  expect(booked.ok()).toBe(true);
  const { appointmentId } = (await booked.json()) as { appointmentId: string };

  await page.goto(`/kalender?datum=${today}`);
  await page.getByTestId(`appointment-${appointmentId}`).click();
  await page.getByTestId("loyalty-paper-4").click();
  await expect(page.getByTestId("loyalty-stamp-line")).toContainText("4/5");
  await page.getByTestId("appointment-complete").click();
  await expect(page.getByTestId("loyalty-stamp-line")).toContainText("Treue-Bonus bereit");
  await page.getByTestId("rebook-weeks-3").click();
  await page.getByTestId("booking-save").click();
  await expect(page.getByTestId("booking-save")).toBeHidden({ timeout: 20_000 });

  const future = addDays(today, 21);
  await page.goto(`/kalender?datum=${future}`);
  await expect(page.getByText("Treue-Bonus (an der Kasse abziehen)").first()).toBeVisible();

  await page.goto("/tagesblatt");
  await page.getByTestId("day-sheet-date").fill(future);
  await expect(page.getByText("Treue-Bonus (an der Kasse abziehen)").first()).toBeVisible();
});
