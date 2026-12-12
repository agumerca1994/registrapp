import { expect, test, type Page } from "@playwright/test";

// Varios espacios con un mismo correo (backend core/spaces.py, lib/accounts.ts):
// crear un negocio desde el hogar, pasar de uno a otro y eliminar sólo ese
// espacio. Crea datos: corre en el proyecto "flows".
test.skip(process.env.NEXT_PUBLIC_FEATURE_SPACES !== "true", "espacios apagado");

const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const NAME = "E2E Espacio";

/** Si la prueba se cortó a mitad, borra el espacio que dejó. */
async function cleanup(page: Page) {
  await page.evaluate(async ([api, name]) => {
    const w = window as unknown as { __e2e?: { authFor: (s: string) => { currentUser: { getIdToken(): Promise<string> } | null } } };
    const user = w.__e2e?.authFor("default").currentUser;
    if (!user) return;
    const auth = { Authorization: `Bearer ${await user.getIdToken()}` };
    const spaces: { tenant_id: number; name: string }[] = await (await fetch(`${api}/spaces`, { headers: auth })).json();
    for (const s of spaces.filter(x => x.name === name)) {
      await fetch(`${api}/auth/me/delete`, {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json", "X-Tood-Space": String(s.tenant_id) },
        body: JSON.stringify({ confirm: "eliminar", scope: "space" }),
      });
    }
    localStorage.removeItem("tood:space:default");
  }, [API, NAME]).catch(() => {});
}

test("espacios: crear un negocio con el mismo correo, pasar entre los dos y eliminar sólo ese", async ({ page }) => {
  // Recorre muchas pantallas: con el tope de 30 s se cortaba sin limpiar.
  test.setTimeout(120_000);
  await page.goto("/settings");
  const spaces = page.getByTestId("spaces");
  await expect(spaces.getByText("E2E Test Household")).toBeVisible();
  // Lo que haya dejado una corrida cortada a la mitad.
  await page.waitForFunction(() => !!(window as unknown as { __e2e?: { authFor(s: string): { currentUser: unknown } } })
    .__e2e?.authFor("default").currentUser);
  await cleanup(page);
  await page.reload();
  try {
    await spaces.getByRole("button", { name: /Crear otro espacio/ }).click();
    const sheet = page.getByRole("dialog", { name: "Otro espacio" });
    await sheet.getByRole("button", { name: "Mi negocio" }).click();
    await sheet.getByLabel("Nombre").fill(NAME);
    await sheet.getByRole("button", { name: "Crear", exact: true }).click();
    await page.waitForURL(/\/dashboard/);

    // Abre en el negocio nuevo: el nombre es el chip para cambiar de espacio.
    const chip = page.getByRole("button", { name: `${NAME}. Cambiar de espacio` });
    await expect(chip).toBeVisible();
    const pick = page.getByRole("dialog", { name: "Pasar a" });
    // Un toque antes de que la página termine de cargar no abre nada.
    await expect(async () => {
      await chip.click();
      await expect(pick).toBeVisible({ timeout: 1500 });
    }).toPass();
    await pick.getByRole("button", { name: /E2E Test Household/ }).click();
    await page.waitForURL(/\/dashboard/);
    await expect(page.getByText(/· Hogar/)).toBeVisible();

    // Desde Configuración: la tarjeta del negocio muestra su código y deja pasar.
    await page.goto("/settings");
    await expect(spaces.getByText("Estás acá")).toHaveCount(1);
    await spaces.getByRole("button", { name: new RegExp(NAME) }).click();
    const card = page.getByRole("dialog", { name: NAME });
    await expect(card.getByText("Código del negocio")).toBeVisible();
    await card.getByRole("button", { name: `Pasar a ${NAME}` }).click();
    await page.waitForURL(/\/dashboard/);
    await expect(page.getByText(/· Negocio/)).toBeVisible();

    // Eliminar sólo el negocio: el hogar sigue, con el mismo login.
    await page.goto("/settings");
    await page.getByRole("button", { name: /Eliminar mi cuenta/ }).click();
    const del = page.getByRole("dialog", { name: "Eliminar tu cuenta" });
    await expect(del.getByRole("radio", { name: new RegExp(NAME) })).toHaveAttribute("aria-checked", "true");
    await del.getByRole("textbox").fill("eliminar");
    await del.getByRole("button", { name: "Eliminar definitivamente" }).click();
    await page.waitForURL(/\/dashboard/);
    await page.goto("/settings");
    await expect(spaces.getByText("E2E Test Household")).toBeVisible();
    await expect(spaces.getByText(NAME)).toHaveCount(0);
  } finally {
    await cleanup(page);
  }
});
