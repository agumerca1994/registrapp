import { test, expect } from "@playwright/test";

// Las pantallas de un NEGOCIO, con la cuenta "E2E Rotisería" de auth.setup.ts.
// Mismo criterio que smoke.spec.ts: cada ruta pinta el layout en vez de rebotar
// o caer en un error. Las rutas de un negocio son otras que las del hogar (ver
// lib/account.ts), por eso tienen su propia lista.
const ROUTES = ["/dashboard", "/ventas", "/expenses", "/productos", "/precios", "/compras", "/cuentas", "/proveedores", "/tarjetas", "/calendario", "/settings"];

for (const route of ROUTES) {
  test(`negocio: ${route} renders the authenticated layout`, async ({ page }) => {
    await page.goto(route);
    await expect(page).toHaveURL(new RegExp(`${route}$`));
    await expect(page.locator("nav").first()).toBeVisible();
    await expect(page.getByText(/algo salió mal|application error/i)).toHaveCount(0);
  });
}

test("negocio: Inicio y navegación son los del negocio", async ({ page }) => {
  await page.goto("/dashboard");
  const sidebar = page.locator("aside nav");
  await expect(sidebar.getByRole("link", { name: "Proveedores y empleados" })).toBeVisible();
  for (const householdOnly of ["Ingresos", "Divisas", "Gastos compartidos", "Créditos", "Objetivos", "Inversiones", "Variables macro"]) {
    await expect(sidebar.getByRole("link", { name: householdOnly })).toHaveCount(0);
  }
  // Sin ventas cargadas, Inicio es la bienvenida de un negocio nuevo.
  await expect(page.getByText(/^Resultado de /).or(page.getByText("Bienvenido a tu negocio en tood"))).toBeVisible();
});

test("negocio: las pantallas del hogar llevan a Inicio", async ({ page }) => {
  // Nueve cargas completas contra el servidor de desarrollo pasan los 30 s por defecto.
  test.setTimeout(90_000);
  for (const route of ["/income", "/divisas", "/shared", "/mortgage", "/creditos", "/ahorro", "/objetivos", "/inversiones", "/macro"]) {
    await page.goto(route);
    await expect(page).toHaveURL(/\/dashboard$/);
  }
});

test("negocio: el formulario de gastos no ofrece compartir", async ({ page }) => {
  await page.goto("/expenses");
  await page.getByRole("button", { name: "Registrar egreso" }).click();
  await expect(page.getByRole("heading", { name: "Nuevo egreso" })).toBeVisible();
  await expect(page.getByText("Proveedor o empleado")).toBeVisible();
  await expect(page.getByText("¿Lo compartís?")).toHaveCount(0);
});

test.describe("hogar", () => {
  test.use({ storageState: "e2e/.auth/user.json" });

  test("un hogar no tiene las pantallas del negocio: llevan a Inicio", async ({ page }) => {
    for (const route of ["/proveedores", "/ventas", "/productos"]) {
      await page.goto(route);
      await expect(page).toHaveURL(/\/dashboard$/);
    }
  });
});

test("negocio nuevo: la bienvenida abre la venta y el cierre sobre Inicio", async ({ browser }) => {
  test.slow();
  // Una cuenta de negocio recién creada (la de los E2E ya tiene ventas).
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  try {
    await page.goto("/login");
    const email = `e2e-negocio-nuevo-${Date.now()}@registrapp.local`;
    const idToken = await page.evaluate(async ({ email }) => {
      const w = window as unknown as { __e2e: { ready: Promise<void>; auth: unknown;
        createUserWithEmailAndPassword: (a: unknown, e: string, p: string) => Promise<{ user: { getIdToken: () => Promise<string> } }> } };
      await w.__e2e.ready;
      const cred = await w.__e2e.createUserWithEmailAndPassword(w.__e2e.auth, email, "e2e-password-123");
      return cred.user.getIdToken();
    }, { email });
    const headers = { Authorization: `Bearer ${idToken}` };
    const api = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
    expect((await page.request.post(`${api}/auth/register`, { headers, data: { tenant_name: "E2E Nuevo", kind: "business" } })).ok()).toBe(true);
    await page.request.post(`${api}/auth/me/skip-whatsapp-gate`, { headers });
    await page.evaluate(() => {
      for (const id of ["sale-form", "close-form", "home-intro"]) localStorage.setItem(`tour_seen_${id}`, "1");
    });

    // `?hora=11` fija la franja del día (sólo en desarrollo).
    await page.goto("/dashboard?hora=11");
    await expect(page.getByText("Bienvenido a tu negocio en tood")).toBeVisible();
    await expect(page.getByRole("heading", { name: "¿Vendiste algo?" })).toBeVisible();
    await page.getByRole("button", { name: "Anotalo", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Nueva venta" })).toBeVisible();
    await expect(page).toHaveURL(/\/dashboard/);
    await page.getByRole("button", { name: "Cancelar" }).click();

    await page.getByRole("button", { name: "¿Preferís anotar el total del día?" }).click();
    await expect(page.getByRole("heading", { name: "Cierre de hoy" })).toBeVisible();
    await expect(page).toHaveURL(/\/dashboard/);

    // Cargado el primer total, Inicio aparece con datos y la guía lo explica
    // aunque este navegador ya haya visto la de Inicio, y termina en el +.
    await page.getByLabel("Contado en Efectivo").fill("25.000");
    await page.getByRole("button", { name: "Cerrar el día" }).click();
    await expect(page.getByText("Lo vendido hoy")).toBeVisible();
    for (const title of ["El resultado del mes", "Cómo te fue", "A un toque"]) {
      await page.getByRole("button", { name: "Siguiente", exact: true }).click();
      await expect(page.getByText(title, { exact: true })).toBeVisible();
    }
    await page.getByRole("button", { name: "Siguiente", exact: true }).click();
    await expect(page.getByText("Tu próxima venta")).toBeVisible();
    await expect(page.getByText("Cuando vendas otra cosa, tocá el + y cargala.")).toBeVisible();
    await page.getByRole("button", { name: "Listo" }).click();
    await expect(page.getByText("Tu próxima venta")).toHaveCount(0);

    // El primer producto con costo lleva a crear la primera lista; sin listas no hay "precios de venta".
    await page.evaluate(() => localStorage.setItem("tour_seen_product-form", "1"));
    await page.goto("/productos?nuevo=1");
    await page.getByRole("button", { name: "Reventa" }).or(page.getByRole("radio", { name: "Reventa" })).or(page.getByRole("tab", { name: "Reventa" })).first().click();
    const name = page.getByLabel("Nombre", { exact: true });
    await name.pressSequentially("coca cola");
    await expect(name).toHaveValue("Coca cola"); // todo texto empieza con mayúscula
    await page.getByLabel(/^Costo/).last().fill("1.000");
    await expect(page.getByRole("button", { name: "Ver los precios de venta" })).toHaveCount(0);
    await page.getByRole("button", { name: "Crear", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Tu primera lista de precios" })).toBeVisible();
    await expect(page.getByText("Elegí el margen de ganancia que se aplica sobre el costo de tus productos.")).toBeVisible();
    await page.getByLabel("Margen sobre el costo").fill("50");
    await page.getByRole("button", { name: "Crear lista" }).click();
    await expect(page.getByTestId("price-list-row")).toContainText("Predeterminada");
    const products = await (await page.request.get(`${api}/products`, { headers })).json();
    expect(Number(products[0].sale_price)).toBe(1500);
  } finally {
    await context.close();
  }
});
