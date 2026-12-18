import { expect, test } from "@playwright/test";

const routes = [
  { path: "/kalender", testId: "page-kalender", label: "Kalender" },
  { path: "/kunden", testId: "page-kunden", label: "Kunden" },
  { path: "/marketing", testId: "page-marketing", label: "Marketing" },
  { path: "/online", testId: "page-online", label: "Online" },
  { path: "/einstellungen", testId: "page-einstellungen", label: "Einstellungen" },
  { path: "/integrationen", testId: "page-integrationen", label: "Integrationen" },
  { path: "/ki-rezeption", testId: "page-ki-rezeption", label: "Kundendialog" },
  { path: "/support", testId: "page-support", label: "Support" },
] as const;

test.describe("Hauptnavigation", () => {
  test.beforeEach(async ({ page }) => {
    const login = await page.request.post("/api/auth/login", {
      data: { email: "empfang.jeannie@salonflow.example", password: "salonflow-dev" },
    });
    expect(login.ok()).toBe(true);
  });

  test("leitet Startseite auf Kalender um", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/kalender$/);
    await expect(page.getByTestId("page-kalender")).toBeVisible();
  });

  for (const route of routes) {
    test(`öffnet ${route.label}`, async ({ page }) => {
      await page.goto("/kalender");
      await page.getByTestId(`nav-${route.path.replace("/", "")}`).click();
      await expect(page).toHaveURL(new RegExp(`${route.path}$`));
      await expect(page.getByTestId(route.testId)).toBeVisible();
      if (route.path === "/kalender" || route.path === "/einstellungen") {
        await expect(page.getByTestId("placeholder-notice")).toBeVisible();
      }
    });
  }

  test("zeigt keine doppelten Mitarbeiter- oder Leistungen-Einträge in der Hauptnavigation", async ({
    page,
  }) => {
    await page.goto("/kalender");
    await expect(page.getByTestId("nav-mitarbeiter")).toHaveCount(0);
    await expect(page.getByTestId("nav-leistungen")).toHaveCount(0);
  });

  test("kann Seitenleiste einklappen", async ({ page }) => {
    await page.goto("/kalender");
    const sidebar = page.getByTestId("app-sidebar");
    await expect(sidebar).toHaveAttribute("data-collapsed", "false");
    await page.getByTestId("sidebar-toggle").click();
    await expect(sidebar).toHaveAttribute("data-collapsed", "true");
  });

  test("Salon-Umschalter zeigt erlaubte Salons", async ({ page }) => {
    await page.goto("/anmelden");
    await page.getByTestId("login-email").fill("owner@salonflow.example");
    await page.getByTestId("login-password").fill("salonflow-dev");
    await page.getByTestId("login-submit").click();
    await expect(page.getByTestId("calendar-board")).toBeVisible();
    await page.getByTestId("salon-selector").selectOption("salon_juliet");
    await expect(page.getByTestId("salon-selector")).toHaveValue("salon_juliet");
  });
});

test("Abmeldung sperrt den Kalender auch nach einem Seitenwechsel", async ({ page }) => {
  await page.goto("/kalender");
  await expect(page).toHaveURL(/\/anmelden$/);
  await expect(page.getByTestId("login-password")).toHaveValue("");
  await page.getByTestId("login-email").fill("empfang.jeannie@salonflow.example");
  await page.getByTestId("login-password").fill("salonflow-dev");
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("calendar-board")).toBeVisible();
  await page.getByTestId("logout").click();
  await expect(page).toHaveURL(/\/anmelden$/);
  await page.goto("/kalender");
  await expect(page).toHaveURL(/\/anmelden$/);
  expect((await page.request.get("/api/auth/me")).status()).toBe(401);
});
