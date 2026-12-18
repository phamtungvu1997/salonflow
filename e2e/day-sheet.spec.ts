import { expect, test } from "@playwright/test";

test("Tagesblatt zeigt die druckbare Tagesliste", async ({ page }) => {
  const login = await page.request.post("/api/auth/login", {
    data: { email: "empfang.jeannie@salonflow.example", password: "salonflow-dev" },
  });
  expect(login.ok()).toBe(true);
  await page.goto("/tagesblatt");
  await expect(page.getByTestId("day-sheet")).toBeVisible();
  await expect(page.getByTestId("day-sheet-print")).toBeVisible();
  await expect(page.getByTestId("nav-tagesblatt")).toBeVisible();
});
