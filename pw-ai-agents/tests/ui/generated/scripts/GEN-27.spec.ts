import { test, expect } from "@playwright/test";
import { testData } from "@helpers/test-data";

// Generated from GEN-27 for https://opensource-demo.orangehrmlive.com/web/index.php/
test("GEN-27: Login to test site", async ({ page }) => {
  await test.step("1. Open login page", async () => {
    await page.goto("./", { waitUntil: "domcontentloaded" });
  });

  await test.step("2. Enter Admin", async () => {
    await page.getByPlaceholder("Username").fill("Admin");
  });

  await test.step("3. Enter password <PASSWORD>", async () => {
    await page.getByPlaceholder("Password").fill(testData("PASSWORD"));
  });

  await test.step("4. Click login button", async () => {
    await page.getByRole("button", { name: "Login" }).click();
  });

  await test.step("5. verify login by checking the text \"Dashboard\".", async () => {
    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  });
});
// checksum: 2e2e3edd3cdd7db8
