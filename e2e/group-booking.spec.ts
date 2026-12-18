import { expect, test } from "@playwright/test";

async function login(page: import("@playwright/test").Page) {
  await page.goto("/anmelden");
  await page.getByTestId("login-email").fill("empfang.jeannie@salonflow.example");
  await page.getByTestId("login-password").fill("salonflow-dev");
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("calendar-board")).toBeVisible();
}

test("Staff Gruppenbuchung speichert 3 Termine mit Gruppenrabatt", async ({ page }) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const staffName = `Gruppe Staff ${stamp}`;
  const serviceName = `Gruppen-Shellac ${stamp}`;
  const primary = `Greta Gruppe ${stamp}`;
  const friendA = `Freundin A ${stamp}`;
  const friendB = `Freundin B ${stamp}`;

  await login(page);

  await page.getByTestId("nav-einstellungen").click();
  await page.getByTestId("settings-nav-employees").click();
  await page.getByTestId("settings-new-employee-btn").click();
  await page.getByTestId("employee-modal-name").fill(staffName);
  await page.getByTestId("employee-modal-save").click();
  await expect(page.getByTestId(`settings-employee-row-${staffName}`)).toBeVisible();

  await page.getByTestId("settings-nav-timetable").click();
  await page.getByTestId(`timetable-cell-${staffName}-1`).click();
  await page.getByTestId("roster-modal-start").fill("09:00");
  await page.getByTestId("roster-modal-end").fill("18:00");
  await page.getByTestId("roster-modal-submit").click();
  await expect(page.getByTestId("timetable-feedback-banner")).toContainText("gespeichert");

  await page.getByTestId("settings-nav-services").click();
  await page.getByTestId("services-create-new-dropdown-btn").click();
  await page.getByTestId("services-menu-add-service").click();
  await page.getByTestId("service-modal-name").fill(serviceName);
  await page.getByTestId("service-modal-duration").selectOption("45");
  await page.getByTestId("service-modal-price").fill("40,00");
  const staffCheckbox = page.getByTestId(`service-modal-staff-${staffName}`);
  if (!(await staffCheckbox.isChecked())) await staffCheckbox.check();
  await page.getByTestId("service-modal-save").click();
  await expect(page.getByTestId("services-settings-feedback")).toContainText(serviceName);

  const servicesRes = await page.request.get("/api/services?salonId=salon_jeannie");
  const servicesBody = (await servicesRes.json()) as {
    services: { id: string; name: string; staffIds: string[] }[];
  };
  const service = servicesBody.services.find((item) => item.name === serviceName);
  expect(service).toBeTruthy();

  const staffRes = await page.request.get("/api/staff?salonId=salon_jeannie");
  const staffBody = (await staffRes.json()) as { staff: { id: string; displayName: string }[] };
  const staffId = staffBody.staff.find((member) => member.displayName === staffName)?.id;
  expect(staffId).toBeTruthy();
  expect(service!.staffIds).toContain(staffId);

  // Three staggered slots on the same eligible staff (avoids multi-staff shift setup).
  const create = await page.request.post("/api/appointments/group", {
    data: {
      salonId: "salon_jeannie",
      idempotencyKey: `e2e_group_${stamp}`,
      guests: [
        { displayName: primary, serviceId: service!.id, staffId, date: "2026-11-09", start: "10:00" },
        { displayName: friendA, serviceId: service!.id, staffId, date: "2026-11-09", start: "11:00" },
        { displayName: friendB, serviceId: service!.id, staffId, date: "2026-11-09", start: "12:00" },
      ],
    },
  });
  expect(create.status(), await create.text()).toBe(201);

  await page.getByTestId("nav-kalender").click();
  await page.getByTestId("calendar-date").fill("2026-11-09");
  await page.getByTestId("calendar-date").blur();
  await expect(page.getByRole("button", { name: new RegExp(primary) })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByRole("button", { name: new RegExp(friendA) })).toBeVisible();
  await expect(page.getByRole("button", { name: new RegExp(friendB) })).toBeVisible();
  await expect(page.getByText("Gruppe").first()).toBeVisible();
  await page.getByRole("button", { name: new RegExp(primary) }).click();
  await expect(page.getByTestId("appointment-group-hint")).toBeVisible();
});

test("Appointment modal Gruppenrabatt und Public Gruppenbuchung", async ({ page, request }) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  await login(page);

  await page.getByTestId("calendar-date").fill("2026-11-16");
  await page.getByRole("button", { name: /Lena.*11:00|Lena Berger 11:00/ }).first().click();
  await expect(page.getByTestId("booking-form")).toBeVisible();
  await page.getByTestId("group-guest-add").click();
  await page.getByTestId("group-guest-add").click();
  await expect(page.getByTestId("group-guests-panel")).toBeVisible();
  await expect(page.getByTestId("group-discount-hint")).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByTestId("nav-einstellungen").click();
  await page.getByTestId("settings-nav-online-bookings").click();
  await expect(page.getByTestId("settings-section-online-bookings")).toBeVisible();
  const enable = page.getByTestId("online-bookings-enabled");
  if ((await enable.count()) > 0 && !(await enable.isChecked())) {
    await enable.check();
    await page.getByTestId("online-bookings-save").click();
  }

  const linksRes = await page.request.get("/api/online-booking/links?salonId=salon_jeannie");
  expect(linksRes.ok()).toBeTruthy();
  const linksBody = (await linksRes.json()) as {
    defaultLink?: { token: string };
    links?: { token: string }[];
  };
  const token = linksBody.defaultLink?.token ?? linksBody.links?.[0]?.token;
  expect(token).toBeTruthy();

  const catalog = await request.get(`/api/public/booking/${token}`);
  expect(catalog.ok()).toBeTruthy();
  const body = (await catalog.json()) as {
    services?: { id: string; eligibleStaffIds: string[] }[];
    rules?: { enabled: boolean };
  };
  expect(body.rules?.enabled !== false).toBeTruthy();
  const service = body.services?.find((item) => item.eligibleStaffIds.length > 0) ?? body.services?.[0];
  expect(service).toBeTruthy();

  // Public availability only returns dates from "today" forward. Prefer midweek demo days.
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
  const candidates = Array.from({ length: 21 }, (_, index) => {
    const [year, month, day] = today.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, day + index + 1, 12)).toISOString().slice(0, 10);
  });
  let dateWithSlots = "";
  let slotStarts: string[] = [];
  for (const date of candidates) {
    const avail = await request.get(
      `/api/public/booking/${token}?date=${date}&serviceId=${service!.id}&staffId=any`,
    );
    if (!avail.ok()) continue;
    const availBody = (await avail.json()) as { availability?: { slots: { start: string }[] } };
    const slots = availBody.availability?.slots ?? [];
    if (slots.length >= 3) {
      dateWithSlots = date;
      slotStarts = slots.slice(0, 3).map((slot) => slot.start);
      break;
    }
  }
  expect(dateWithSlots, "expected public slots within the advance horizon").toBeTruthy();

  await page.goto(`/b/${token}`);
  await expect(page.getByTestId("public-booking-page")).toBeVisible();
  await page.getByTestId(`public-service-${service!.id}`).click();
  await page.getByTestId("public-booking-date").fill(dateWithSlots);
  await expect(page.getByTestId(`public-slot-${slotStarts[0]}`)).toBeVisible({ timeout: 15_000 });
  await page.getByTestId(`public-slot-${slotStarts[0]}`).click();

  await page.getByTestId("public-group-add").click();
  await page.getByTestId("public-group-add").click();
  await page.getByTestId("public-group-first-0").fill(`Mia${stamp}`);
  await page.getByTestId("public-group-last-0").fill("Freundin");
  await page.getByTestId("public-group-first-1").fill(`Lia${stamp}`);
  await page.getByTestId("public-group-last-1").fill("Freundin");
  await expect(page.getByTestId("public-group-discount-hint")).toBeVisible();

  for (const index of [0, 1] as const) {
    const start = slotStarts[index + 1]!;
    const slotBtn = page.getByTestId(`public-group-slot-${index}-${start}`);
    await expect(slotBtn).toBeVisible({ timeout: 15_000 });
    await slotBtn.click();
  }

  await page.getByTestId("public-first-name").fill("Primary");
  await page.getByTestId("public-last-name").fill(`Booker${stamp}`);
  await page.getByTestId("public-email").fill(`gruppe.${stamp}@example.test`);
  await page.getByTestId("public-phone").fill("+49 151 0000999");
  await page.getByTestId("public-privacy-consent").check();
  await page.getByTestId("public-booking-submit").click();

  await expect(page.getByTestId("public-booking-confirmation")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("public-group-confirmation-list")).toBeVisible();
});
