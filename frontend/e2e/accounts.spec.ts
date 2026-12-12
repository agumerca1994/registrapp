import { expect, test } from "@playwright/test";

// Varias cuentas en el dispositivo (lib/accounts.ts): agregar la del negocio
// desde la sesión del hogar, pasar de una a otra y cerrar sólo la actual.
test.skip(process.env.NEXT_PUBLIC_FEATURE_MULTI_ACCOUNT !== "true", "multicuenta apagado");

const PASSWORD = "e2e-test-password-123";

test("cuentas: agregar otra, pasar entre las dos y cerrar sólo la actual", async ({ page }) => {
  await page.goto("/settings");
  const box = page.getByTestId("accounts");
  await expect(box.getByText("e2e@registrapp.local")).toBeVisible();
  await expect(box.getByText("Hogar · E2E Test Household")).toBeVisible();

  // El login de Google no existe en el emulador: se entra con contraseña al lugar libre.
  await page.waitForFunction(() => !!(window as unknown as { __e2eAccounts?: unknown }).__e2eAccounts);
  await page.evaluate(([email, pw]) =>
    (window as unknown as { __e2eAccounts: { add: (e: string, p: string) => Promise<void> } })
      .__e2eAccounts.add(email, pw), ["e2e-negocio@registrapp.local", PASSWORD]);
  await page.waitForURL(/\/dashboard/);

  await page.goto("/settings");
  await expect(box.getByText("Negocio · E2E Rotisería")).toBeVisible();
  // La otra se ofrece para pasar.
  await box.getByRole("button", { name: /e2e@registrapp\.local.*E2E Test Household/ }).click();
  await page.waitForURL(/\/dashboard/);
  await page.goto("/settings");
  await expect(box.getByText("Hogar · E2E Test Household")).toBeVisible();
  await expect(box.getByRole("button", { name: /e2e-negocio@registrapp\.local.*E2E Rotisería/ })).toBeVisible();

  // Volver al negocio y cerrar esa sesión: queda el hogar, sin volver a entrar.
  await box.getByRole("button", { name: /e2e-negocio@registrapp\.local.*E2E Rotisería/ }).click();
  await page.waitForURL(/\/dashboard/);
  await page.goto("/settings");
  await box.getByRole("button", { name: "Cerrar sesión de esta cuenta" }).click();
  await page.waitForURL(/\/dashboard/);
  await page.goto("/settings");
  await expect(box.getByText("Hogar · E2E Test Household")).toBeVisible();
  await expect(box.getByText("e2e-negocio@registrapp.local")).toHaveCount(0);
  await expect(box.getByRole("button", { name: "Cerrar sesión" })).toBeVisible();
});
