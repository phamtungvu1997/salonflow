import { expect, test } from "@playwright/test";

const monday = "2026-11-09";
const endpoint = `/api/calendar?salonId=salon_jeannie&date=${monday}`;
test.beforeEach(async ({ page }) => {
  const response = await page.request.post("/api/auth/login", {
    data: { email: "empfang.jeannie@salonflow.example", password: "salonflow-dev" },
  });
  expect(response.ok()).toBe(true);
});

test("Tagesliste zeigt die tatsächlichen Termine und startet einen Folgetermin am Tablet", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1100 });
  const response = await page.request.get(endpoint);
  expect(response.ok()).toBe(true);
  const { appointments }: { appointments: { id: string; staffId: string }[] } = await response.json();
  await page.goto(`/kalender?datum=${monday}`);
  await expect(page.getByTestId("appointment-appt_demo_1")).toBeVisible();
  await page.getByTestId("column-staff_lena").click();
  await expect(page.getByTestId("column-staff_emma")).toHaveCount(0);
  const count = appointments.filter((visit) => visit.staffId === "staff_lena").length;
  await expect(page.getByTestId("schedule-count-staff_lena")).toHaveText(`${count} Termine`);
  await page.getByTestId("column-staff_lena").click();
  await page.getByTestId("calendar-view-bracket").click();
  await page.getByTestId("calendar-view-week").click();
  const mondayCount = page.getByTestId(`schedule-count-${monday}`);
  await expect(mondayCount).toHaveText(`${appointments.length} Termine`);
  for (const { id } of appointments) await expect(page.getByTestId(`week-appointment-${id}`)).toBeVisible();
  await mondayCount.click();
  const agenda = page.getByTestId("day-agenda");
  await expect(agenda.getByRole("listitem")).toHaveCount(appointments.length);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/reception-tablet.png" });
  const search = agenda.getByRole("searchbox");
  await search.fill("Kein Treffer");
  await expect(agenda).toContainText("Keine passenden Termine");
  await search.fill("klara beispiel");
  const row = agenda.getByRole("listitem").filter({ has: page.getByTestId("agenda-appt_demo_1") });
  await row.getByRole("button", { name: "Folgetermin für Klara Beispiel" }).click();
  await expect(page.getByTestId("booking-form")).toContainText("Klara Beispiel");
  await expect(page.getByTestId("booking-service")).toContainText("Shellac");
  await page.getByTestId("booking-close").click();
  await expect(agenda).toBeVisible();
  await expect(page.getByTestId("calendar-date")).toHaveValue(monday);
  await row.getByTestId("agenda-appt_demo_1").click();
  await expect(page.getByTestId("appointment-dialog")).toContainText("Klara Beispiel");
});

test("Ein fehlgeschlagener Tageswechsel zeigt keine Termine vom Vortag", async ({ page }) => {
  await page.goto(`/kalender?datum=${monday}`);
  const original = page.getByTestId("appointment-appt_demo_1");
  await expect(original).toBeVisible();
  const url = "**/api/calendar?*date=2026-11-10";
  await page.route(url, (route) => route.abort());
  await page.getByRole("button", { name: "Nächster Tag" }).click();
  const alert = page.getByTestId("calendar-load-error");
  await expect(alert).toContainText("nicht aktualisiert");
  await expect(original).toHaveCount(0);
  await page.unroute(url);
  await page.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(page.getByTestId("appointment-appt_demo_10")).toBeVisible();
  await expect(original).toHaveCount(0);
  await expect(alert).toHaveCount(0);
});
