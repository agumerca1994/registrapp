import { test, expect, type Page, type APIRequestContext } from "@playwright/test";

/**
 * El primer flujo de un negocio, de punta a punta: alta de un proveedor, un
 * gasto asignado a él y que Inicio lo muestre. Se verifica en pantalla y por
 * la API, y lo creado se limpia en `finally` (el proveedor se archiva: no se
 * borra nunca, por eso el nombre lleva la hora).
 */

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

// En serie: los flujos comparten la misma cuenta de negocio y el mismo día, y
// el de ventas cierra la caja con lo que hay. En paralelo, una venta del flujo
// de stock aparecía en el cierre del otro.
test.describe.configure({ mode: "serial" });

async function tokenOf(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const w = window as unknown as { __e2e: { ready: Promise<void>; auth: { authStateReady: () => Promise<void>; currentUser: { getIdToken: () => Promise<string> } } } };
    await w.__e2e.ready;
    await w.__e2e.auth.authStateReady();
    return w.__e2e.auth.currentUser.getIdToken();
  });
}

function api(req: APIRequestContext, token: string) {
  const headers = { Authorization: `Bearer ${token}` };
  return {
    get: async (path: string) => (await req.get(`${API_URL}${path}`, { headers })).json(),
    post: async (path: string, data: unknown) => (await req.post(`${API_URL}${path}`, { headers, data })).json(),
    patch: (path: string, data: unknown) => req.patch(`${API_URL}${path}`, { headers, data }),
    put: (path: string, data: unknown) => req.put(`${API_URL}${path}`, { headers, data }),
    del: (path: string) => req.delete(`${API_URL}${path}`, { headers }),
  };
}

/** El día de negocio, igual que lib/sales.ts: Argentina, con corte a las 5. */
function businessToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(Date.now() - 5 * 3600 * 1000));
}

type Api = ReturnType<typeof api>;

/** Deja el día sin ventas ni cierre: la cuenta de negocio es sólo de los E2E. */
async function clearDay(a: Api, day: string) {
  const summary: { tickets: { id: number }[]; close: unknown } = await a.get(`/sales/day/${day}`);
  for (const t of summary.tickets) await a.del(`/sales/${t.id}`);
  if (summary.close) await a.del(`/sales/close/${day}`);
}

/** El chip de un producto en "Nueva venta". La fila sugiere sólo los 6 más
 *  vendidos: uno recién creado puede no estar, y entonces se busca con la lupa. */
async function saleChip(page: Page, name: string) {
  const chip = page.getByRole("button", { name: new RegExp(name) });
  const lupa = page.getByRole("button", { name: "Buscar otro producto" });
  await expect(chip.or(lupa).first()).toBeVisible();
  if (!(await chip.isVisible())) {
    await lupa.click();
    await page.getByLabel("Buscar un producto en la venta").fill(name);
  }
  return chip;
}

const form = (page: Page) => page.locator("form").filter({ has: page.getByLabel("Descripción") });
// El combo que sigue a un rótulo: los campos del formulario no tienen
// aria-label propio, y por posición se rompen apenas cambia el orden.
const comboAfter = (page: Page, label: string | RegExp) =>
  form(page).getByText(label, { exact: typeof label === "string" }).locator("..").getByRole("combobox");

async function pickOption(page: Page, combobox: ReturnType<Page["getByRole"]>, name: string | RegExp) {
  await combobox.click();
  await page.getByRole("option", { name }).first().click();
}

test("proveedor → gasto asignado → Inicio lo muestra", async ({ page, request }) => {
  const stamp = Date.now();
  const name = `E2E Distribuidora ${stamp}`;
  const desc = `E2E-negocio-${stamp}`;
  await page.goto("/proveedores");
  const a = api(request, await tokenOf(page));
  let payeeId: number | undefined;
  try {
    // 1. Alta desde la pantalla, con su categoría habitual.
    await page.getByRole("button", { name: "Nuevo proveedor o empleado" }).click();
    await expect(page.getByRole("heading", { name: "Nuevo proveedor o empleado" })).toBeVisible();
    await page.getByPlaceholder("Distribuidora Norte").fill(name);
    await pickOption(page, page.getByRole("combobox").first(), "Mercadería");
    await page.getByRole("button", { name: "Crear", exact: true }).click();
    await expect(page.getByTestId("payee-row").filter({ hasText: name })).toBeVisible();
    const payees: { id: number; name: string; default_category_id: number | null }[] = await a.get("/payees");
    payeeId = payees.find(p => p.name === name)?.id;
    expect(payeeId).toBeDefined();

    // 2. Un gasto a su nombre: elegirlo propone su categoría.
    await page.goto("/expenses");
    await page.getByRole("button", { name: "Registrar egreso" }).click();
    await pickOption(page, comboAfter(page, /^Proveedor o empleado/), name);
    await expect(comboAfter(page, "Categoría")).toContainText("Mercadería");
    await page.getByLabel("Monto").fill("18.000");
    await page.getByLabel("Descripción").fill(desc);
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByRole("heading", { name: "Nuevo egreso" })).toHaveCount(0);

    // 3. La fila lo muestra y quedó guardado con su payee.
    const row = page.getByRole("button").filter({ hasText: desc });
    await expect(row).toContainText(name);
    const entries: { payee_id: number | null; amount: string }[] = await a.get(`/expenses/entries?q=${desc}`);
    expect(entries).toHaveLength(1);
    expect(entries[0].payee_id).toBe(payeeId);
    // La búsqueda también lo encuentra por el nombre del proveedor.
    const byPayee: { description: string }[] = await a.get(`/expenses/entries?q=${encodeURIComponent(name)}`);
    expect(byPayee.some(e => e.description === desc)).toBe(true);

    // 4. Inicio: a quién se le pagó.
    await page.goto("/dashboard");
    await page.getByRole("group", { name: "Desglose del mes" }).getByRole("button", { name: "A quién" }).click();
    await expect(page.getByText(/Proveedores y empleados · /)).toBeVisible();
    await expect(page.getByText(name)).toBeVisible();
  } finally {
    const entries: { id: number; description?: string }[] = await a.get(`/expenses/entries?q=${desc}`);
    for (const e of entries.filter(x => x.description === desc)) await a.del(`/expenses/entries/${e.id}`);
    if (payeeId) await a.patch(`/payees/${payeeId}`, { is_active: false });
  }
});


test("producto → venta → dos ventas a la vez → cierre → Inicio", async ({ page, request }) => {
  const stamp = Date.now();
  const day = businessToday();
  await page.goto("/ventas");
  const a = api(request, await tokenOf(page));
  await clearDay(a, day);
  const product = await a.post("/products", { name: `E2E Empanada ${stamp}`, cost: 1500 });
  try {
    // 1. Una venta desde la pantalla: tocar el producto dos veces y cobrar.
    await page.reload();
    await page.getByRole("button", { name: "Nueva venta" }).click();
    const chip = await saleChip(page, `E2E Empanada ${stamp}`);
    await chip.click();
    await chip.click();
    await expect(page.getByLabel("Cantidad")).toHaveText("2");
    await page.getByRole("button", { name: /^Cobrar/ }).click();
    // Cobrar pregunta cómo te pagaron: un toque en el medio guarda la venta.
    await page.getByTestId("charge-methods").getByRole("button", { name: "Efectivo" }).click();
    await expect(page.getByRole("heading", { name: "Nueva venta" })).toHaveCount(0);
    await expect(page.getByTestId("sale-row").filter({ hasText: `E2E Empanada ${stamp} ×2` })).toBeVisible();

    // 2. Dos ventas a la vez contra Postgres: el ingreso del día no se pisa.
    await Promise.all([
      a.post("/sales", { sale_date: day, payments: [{ method: "efectivo", amount: 1000 }], client_ref: `e2e-a-${stamp}` }),
      a.post("/sales", { sale_date: day, payments: [{ method: "mercadopago", amount: 2500 }], client_ref: `e2e-b-${stamp}` }),
    ]);
    const income: { amount: string; source: { name: string } }[] =
      await a.get(`/income/entries?date_from=${day}&date_to=${day}`);
    const ventas = income.filter(e => e.source.name === "Ventas");
    expect(ventas).toHaveLength(1);
    expect(Number(ventas[0].amount)).toBe(3000 + 1000 + 2500);

    // 3. El cierre: se precarga con lo vendido y el día pasa a sumar lo contado.
    await page.reload();
    await page.getByRole("button", { name: "Cerrar el día" }).click();
    await expect(page.getByLabel("Contado en Efectivo")).toHaveValue("4.000");
    await page.getByLabel("Contado en Efectivo").fill("4.500");
    // Contar de más no muestra "sin ticket" en el medio (sólo lo que falta se avisa).
    const closeSheet = page.getByRole("dialog", { name: /^Cierre/ });
    await expect(closeSheet.getByText("Total contado")).toBeVisible();
    await expect(closeSheet.getByText(/sin ticket/)).toHaveCount(0);
    await page.getByRole("button", { name: "Cerrar el día" }).last().click();
    await expect(page.getByText("Cerrado", { exact: true })).toBeVisible();
    const summary: { total: string } = await a.get(`/sales/day/${day}`);
    expect(Number(summary.total)).toBe(4500 + 2500);

    // 4. Inicio: el resultado del mes y las ventas por medio de pago.
    await page.goto("/dashboard");
    await expect(page.getByText(/^Resultado de /)).toBeVisible();
    await expect(page.getByText(/Ventas por medio de pago · /)).toBeVisible();
  } finally {
    await clearDay(a, day);
    await a.patch(`/products/${product.id}`, { is_active: false });
  }
});

test("stock: producción → una venta resta → conteo → una compra suma", async ({ page, request }) => {
  const stamp = Date.now();
  const day = businessToday();
  await page.goto("/productos");
  const a = api(request, await tokenOf(page));
  const product = await a.post("/products", { name: `E2E Milanesa ${stamp}`, cost: 5000, track_stock: true });
  const level = async () => {
    const levels: { product_id: number; on_hand: string }[] = await a.get("/stock");
    return Number(levels.find(l => l.product_id === product.id)?.on_hand ?? 0);
  };
  const row = () => page.getByTestId("product-row").filter({ hasText: `E2E Milanesa ${stamp}` });
  let saleId: number | undefined;
  try {
    // 1. Producción desde la ficha del producto.
    await page.reload();
    await row().click();
    await page.getByRole("dialog", { name: `E2E Milanesa ${stamp}` }).getByRole("button", { name: "Produje" }).click();
    await page.getByLabel("Cuántas hiciste").fill("30");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByTestId("product-stock")).toContainText("30");
    await page.getByRole("button", { name: "Cerrar" }).click();
    await expect(row()).toContainText("Hay 30");

    // 2. Una venta resta (sin frenarse aunque no alcance).
    const sale = await a.post("/sales", {
      sale_date: day, lines: [{ product_id: product.id, qty: 4, unit_price: 5000 }],
      payments: [{ method: "efectivo", amount: 20000 }],
    });
    saleId = sale.id;
    expect(await level()).toBe(26);

    // 3. Un conteo deja lo que hay de verdad.
    await page.reload();
    await row().click();
    await page.getByRole("dialog", { name: `E2E Milanesa ${stamp}` }).getByRole("button", { name: "Ajustar" }).click();
    await page.getByLabel("Cuántas quedan").fill("25");
    await page.getByRole("button", { name: "Guardar" }).click();
    await page.getByRole("button", { name: "Ahora no" }).click();
    // Al guardar vuelve la ficha, con el stock nuevo.
    await expect(page.getByTestId("product-stock")).toContainText("25");
    await page.getByRole("button", { name: "Cerrar" }).click();
    await expect(row()).toContainText("Hay 25");

    // 4. Una compra con "entra al stock" suma.
    await page.goto("/expenses");
    await page.getByRole("button", { name: "Registrar egreso" }).click();
    const form = page.locator("form").filter({ has: page.getByLabel("Descripción") });
    await form.getByText("Categoría", { exact: true }).locator("..").getByRole("combobox").click();
    await page.getByRole("option", { name: "Mercadería" }).first().click();
    await page.getByLabel("Monto").fill("60.000");
    await page.getByLabel("Descripción").fill(`E2E-compra-${stamp}`);
    await page.getByRole("group", { name: "¿Entra al stock?" }).getByRole("button", { name: "Sí", exact: true }).click();
    await page.getByTestId("stock-line").getByRole("combobox").click();
    await page.getByRole("option", { name: `E2E Milanesa ${stamp}` }).click();
    await page.getByLabel("Cantidad que entra").fill("12");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByRole("heading", { name: "Nuevo egreso" })).toHaveCount(0);
    expect(await level()).toBe(37);

    // 5. El cierre con unidades (por la API, el camino que usa la pantalla):
    // salieron 6 en el día, 4 ya los restó la venta, el cierre resta 2.
    await request.put(`${API_URL}/sales/close/${day}`, {
      headers: { Authorization: `Bearer ${await tokenOf(page)}` },
      data: { counted: [{ method: "efectivo", amount: 20000 }], units: [{ product_id: product.id, qty: 6 }] },
    });
    expect(await level()).toBe(35);
  } finally {
    await a.del(`/sales/close/${day}`);
    const entries: { id: number; description?: string }[] = await a.get(`/expenses/entries?q=E2E-compra-${stamp}`);
    for (const e of entries) await a.del(`/expenses/entries/${e.id}`);
    if (saleId) await a.del(`/sales/${saleId}`);
    const moves: { id: number; sale_id: number | null; expense_entry_id: number | null }[] =
      await a.get(`/stock/movements?product_id=${product.id}`);
    for (const m of moves.filter(x => !x.sale_id && !x.expense_entry_id)) await a.del(`/stock/movements/${m.id}`);
    await a.patch(`/products/${product.id}`, { is_active: false });
  }
});

test("entró mercadería: un producto que no existe se crea y suma en el mismo paso", async ({ page, request }) => {
  const stamp = Date.now();
  const name = `E2E Alfajor ${stamp}`;
  await page.goto("/productos");
  const a = api(request, await tokenOf(page));
  try {
    await page.getByRole("button", { name: "Entró mercadería o produje" }).click();
    await page.getByLabel("Buscar un producto").fill(name);
    await page.getByRole("option", { name: `Crear «${name}»` }).click();
    await page.getByRole("group", { name: "Tipo de producto" }).getByRole("button", { name: "Reventa" }).click();
    await page.getByLabel("Costo").fill("1.200");
    await page.getByLabel("Cuántas entraron").fill("24");
    await page.getByRole("button", { name: "Crear y sumar 24" }).click();
    await expect(page.getByTestId("product-row").filter({ hasText: name })).toContainText("Hay 24");
    const created = (await a.get("/products")).find((p: { name: string }) => p.name === name);
    expect(created.kind).toBe("reventa");
    expect(Number(created.cost)).toBe(1200);
  } finally {
    const created = (await a.get("/products?include_inactive=true")).find((p: { name: string }) => p.name === name);
    if (created) {
      const moves: { id: number }[] = await a.get(`/stock/movements?product_id=${created.id}`);
      for (const m of moves) await a.del(`/stock/movements/${m.id}`);
      await a.patch(`/products/${created.id}`, { is_active: false });
    }
  }
});

test("nuevo producto con foto: se achica, se sube y se ve en la lista y en la ficha", async ({ page, request }) => {
  const stamp = Date.now();
  const name = `E2E Tarta ${stamp}`;
  // 16×16 naranja: alcanza para que el navegador la decodifique y la achique.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAFklEQVR4nGN4FqVBEmIY1TCqYfhqAAAhaGgQjOlHIAAAAABJRU5ErkJggg==", "base64");
  await page.goto("/productos");
  const a = api(request, await tokenOf(page));
  try {
    await page.getByRole("button", { name: "Nuevo producto" }).click();
    await page.getByLabel("Nombre").fill(name);
    await page.getByTestId("product-photo-input").setInputFiles({ name: "tarta.png", mimeType: "image/png", buffer: png });
    await expect(page.getByRole("button", { name: "Cambiar la foto" })).toBeVisible();
    await page.getByRole("button", { name: "Crear", exact: true }).click();

    const row = page.getByTestId("product-row").filter({ hasText: name });
    await expect(row.locator("img")).toBeVisible();
    const created = (await a.get("/products")).find((p: { name: string }) => p.name === name);
    expect(created.photo_rev).toBe(1);

    await row.click();
    await expect(page.getByTestId("product-photo").locator("img")).toBeVisible();

    // Editar y sacarla: la lista vuelve a la inicial.
    await page.getByRole("button", { name: "Editar" }).click();
    await page.getByRole("button", { name: "Sacar la foto" }).click();
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(row.locator("img")).toHaveCount(0);
    expect((await a.get("/products")).find((p: { name: string }) => p.name === name).photo_rev).toBeNull();
  } finally {
    const created = (await a.get("/products?include_inactive=true")).find((p: { name: string }) => p.name === name);
    if (created) await a.patch(`/products/${created.id}`, { is_active: false });
  }
});

test("actualizar precios: sube el costo y el precio propio, queda en el historial y se deshace", async ({ page, request }) => {
  const stamp = Date.now();
  const resale = `E2E Gaseosa ${stamp}`;
  const made = `E2E Lemon pie ${stamp}`;
  await page.goto("/precios");
  const a = api(request, await tokenOf(page));
  const p1 = await a.post("/products", { name: resale, kind: "reventa", cost: 1000 });
  const p2 = await a.post("/products", { name: made, kind: "elaborado", pricing: "precio", price: 3000 });
  // Un precio fijo en la predeterminada sube con el producto: si no, Productos seguía con el viejo.
  const def = (await a.get("/price-lists")).find((l: { is_default: boolean }) => l.is_default);
  await a.put(`/price-lists/${def.id}/items/${p1.id}`, { price: 1500, excluded: false });
  try {
    expect(p2.pricing).toBe("precio");
    await page.reload();
    await page.getByRole("button", { name: "Actualizar precios" }).click();
    await page.getByRole("group", { name: "A qué productos" }).getByRole("button", { name: "Elegir" }).click();
    await page.getByLabel(`Actualizar ${resale}`).check();
    await page.getByLabel(`Actualizar ${made}`).check();
    await page.getByRole("textbox", { name: "Cuánto" }).fill("10");
    await expect(page.getByTestId("update-row").filter({ hasText: made })).toContainText("3.300");
    await page.getByRole("button", { name: "Actualizar 2 productos" }).click();
    await expect(page.getByTestId("last-update")).toContainText("Subiste 10% a 2 productos");

    const after = await a.get("/products");
    expect(Number(after.find((p: { id: number }) => p.id === p1.id).cost)).toBe(1100);
    expect(Number(after.find((p: { id: number }) => p.id === p2.id).price)).toBe(3300);

    // El historial, en la ficha, y el precio fijo actualizado en la fila.
    await page.goto("/productos");
    await expect(page.getByTestId("product-row").filter({ hasText: resale })).toContainText("1.650");
    await page.getByTestId("product-row").filter({ hasText: resale }).click();
    await page.getByRole("button", { name: "Cómo cambió el precio" }).click();
    await expect(page.getByTestId("price-history")).toContainText("actualización de precios");
    await page.keyboard.press("Escape");

    // Deshacer vuelve los dos.
    await page.goto("/precios");
    await page.getByTestId("last-update").getByRole("button", { name: "Deshacer" }).click();
    await expect(page.getByTestId("last-update")).toHaveCount(0);
    const back = await a.get("/products");
    expect(Number(back.find((p: { id: number }) => p.id === p1.id).cost)).toBe(1000);
    expect(Number(back.find((p: { id: number }) => p.id === p2.id).price)).toBe(3000);
    const fixedBack = (await a.get(`/price-lists/${def.id}/prices`)).find((r: { product_id: number }) => r.product_id === p1.id);
    expect(Number(fixedBack.price)).toBe(1500);
  } finally {
    await a.put(`/price-lists/${def.id}/items/${p1.id}`, { price: null, excluded: false });
    await a.patch(`/products/${p1.id}`, { is_active: false });
    await a.patch(`/products/${p2.id}`, { is_active: false });
  }
});

test("catálogo: se comparte una lista, el cliente arma el pedido por WhatsApp y apagarlo mata el link", async ({ page, request }) => {
  const stamp = Date.now();
  const listName = `E2E Catálogo ${stamp}`;
  const name = `E2E Medialuna ${stamp}`;
  await page.goto("/precios");
  const a = api(request, await tokenOf(page));
  const product = await a.post("/products", { name, kind: "reventa", cost: 500 });
  const list = await a.post("/price-lists", { name: listName, markup_pct: 100 });
  try {
    await page.goto(`/precios/${list.id}`);
    await page.getByRole("button", { name: "Compartir como catálogo" }).click();
    const card = page.getByTestId("catalog-card");
    await expect(card).toContainText("Catálogo compartido");
    await card.getByRole("button", { name: /^(Agregar|Cambiar)$/ }).click();
    await page.getByLabel("Número de WhatsApp").fill("351 123 4567");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(card).toContainText("+54 9 3511234567");

    const shared = (await a.get("/price-lists")).find((l: { id: number }) => l.id === list.id);
    expect(shared.catalog_phone).toBe("+5493511234567");

    // Lo que ve el cliente: el precio de esta lista (500 + 100%), y el pedido sale por WhatsApp.
    await page.goto(`/c/${shared.catalog_token}`);
    const item = page.getByTestId("catalog-item").filter({ hasText: name });
    await expect(item).toContainText("$ 1.000");
    await page.getByRole("button", { name: `Agregar ${name}` }).click();
    await page.getByRole("button", { name: `Sumar ${name}` }).click();
    const order = page.getByTestId("catalog-order");
    await expect(order).toContainText("$ 2.000");
    const href = decodeURIComponent((await order.getAttribute("href")) ?? "");
    expect(href).toContain("https://wa.me/5493511234567?text=");
    expect(href).toContain(`2 × ${name}`);

    // Dejar de compartir: el link deja de andar.
    await page.goto(`/precios/${list.id}`);
    await page.getByRole("button", { name: "Dejar de compartir" }).click();
    await page.getByRole("button", { name: "Sí" }).click();
    await expect(card).toContainText("Compartir como catálogo");
    await page.goto(`/c/${shared.catalog_token}`);
    await expect(page.getByText("Este catálogo ya no está disponible")).toBeVisible();
  } finally {
    await a.patch(`/price-lists/${list.id}`, { is_active: false });
    await a.patch(`/products/${product.id}`, { is_active: false });
  }
});

test("listas de precios: costo + margen, un precio fijo y la venta con otra lista", async ({ page, request }) => {
  const stamp = Date.now();
  const listName = `E2E Mayorista ${stamp}`;
  const name = `E2E Pastafrola ${stamp}`;
  const other = `E2E Budín ${stamp}`;
  await page.goto("/precios");
  const a = api(request, await tokenOf(page));
  const product = await a.post("/products", { name, cost: 1000 });
  const product2 = await a.post("/products", { name: other, cost: 2000 });
  let listId: number | undefined;
  try {
    // La lista: costo + 30%, redondeado a $50. La predeterminada no se toca:
    // los demás flujos venden al costo con la "General".
    await page.reload();
    await page.getByRole("button", { name: "Nueva lista" }).click();
    await page.getByLabel("Nombre de la lista").fill(listName);
    await page.getByLabel("Margen sobre el costo").fill("30");
    await page.getByRole("radiogroup", { name: "Redondeo" }).getByRole("radio", { name: "$50", exact: true }).click();
    await expect(page.getByTestId("list-example")).toContainText("$ 1.300");
    await page.getByRole("button", { name: "Crear lista" }).click();

    await page.getByTestId("price-list-row").filter({ hasText: listName }).click();
    await expect(page.getByRole("heading", { name: listName })).toBeVisible();
    const row = page.getByTestId("price-row").filter({ hasText: name });
    await expect(row).toContainText("$ 1.300");
    listId = Number(page.url().split("/").pop());

    // Un precio fijo le gana al margen.
    await row.click();
    await page.getByRole("radiogroup", { name: "De dónde sale el precio" }).getByRole("radio", { name: "Precio fijo" }).click();
    await page.getByLabel("Precio fijo", { exact: true }).fill("1.250");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(row).toContainText("Precio fijo");
    await expect(row).toContainText("$ 1.250");

    // Y otro producto queda afuera de la lista.
    await page.getByTestId("price-row").filter({ hasText: other }).click();
    await page.getByRole("radiogroup", { name: "De dónde sale el precio" }).getByRole("radio", { name: "No se vende en esta lista" }).click();
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(page.getByTestId("price-row").filter({ hasText: other })).toContainText("No se vende en esta lista");

    // La venta: con la predeterminada vale el costo; con la mayorista, el fijo.
    await page.goto("/ventas?nueva=1");
    await (await saleChip(page, name)).click();
    await expect(page.getByLabel("Total cobrado")).toHaveValue("1.000");
    await page.getByTestId("sale-list").getByRole("combobox").click();
    await page.getByRole("option", { name: listName }).click();
    await expect(page.getByLabel("Total cobrado")).toHaveValue("1.250");
    const lupa = page.getByRole("button", { name: "Buscar otro producto" });
    if (await lupa.isVisible()) { await lupa.click(); await page.getByLabel("Buscar un producto en la venta").fill(other); }
    await expect(page.getByRole("button", { name: new RegExp(other) })).toHaveCount(0);
    await page.getByRole("button", { name: /^Cobrar/ }).click();
    await page.getByTestId("charge-methods").getByRole("button", { name: "Efectivo" }).click();
    await expect(page.getByRole("heading", { name: "Nueva venta" })).toHaveCount(0);
    const day: { tickets: { id: number; price_list_id: number; total: string; lines: { product_id: number }[] }[] } =
      await a.get(`/sales/day/${businessToday()}`);
    const sale = day.tickets.find(s => s.lines.some(l => l.product_id === product.id));
    expect(sale?.price_list_id).toBe(listId);
    expect(Number(sale?.total)).toBe(1250);
    if (sale) await a.del(`/sales/${sale.id}`);

    // Elegir de una vez qué va: sale la pastafrola (con su fijo), vuelve el budín.
    await page.goto(`/precios/${listId}`);
    await page.getByTestId("price-list-choose").click();
    const chooser = page.getByTestId("price-list-products");
    const pick = (n: string) => chooser.getByTestId("price-list-product").filter({ hasText: n });
    await expect(pick(other)).toHaveAttribute("aria-checked", "false");
    await pick(name).click();
    await pick(other).click();
    await chooser.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(chooser).toHaveCount(0);
    await expect(page.getByTestId("price-row").filter({ hasText: name })).toContainText("No se vende en esta lista");
    await expect(page.getByTestId("price-row").filter({ hasText: other })).toContainText("$ 2.600");
    // Vuelve con el precio fijo que tenía.
    await page.getByTestId("price-list-choose").click();
    await pick(name).click();
    await chooser.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(page.getByTestId("price-row").filter({ hasText: name })).toContainText("$ 1.250");
  } finally {
    if (listId) await a.patch(`/price-lists/${listId}`, { is_active: false });
    await a.patch(`/products/${product.id}`, { is_active: false });
    await a.patch(`/products/${product2.id}`, { is_active: false });
  }
});

test("por kilo: se crea vendiéndose por kilo, la producción y el stock van en kilos y la venta pide los kilos", async ({ page, request }) => {
  const stamp = Date.now();
  const day = businessToday();
  const name = `E2E Helado ${stamp}`;
  await page.goto("/productos");
  const a = api(request, await tokenOf(page));
  await clearDay(a, day);
  try {
    await page.getByRole("button", { name: "Entró mercadería o produje" }).click();
    await page.getByLabel("Buscar un producto").fill(name);
    await page.getByRole("option", { name: `Crear «${name}»` }).click();
    await page.getByRole("group", { name: "Se vende por" }).getByRole("button", { name: "Kilo" }).click();
    await page.getByLabel("Precio de venta del kilo").fill("8.000");
    await page.getByLabel("Cuántos kilos hiciste").fill("2,5");
    await page.getByRole("button", { name: "Crear y sumar 2,5 kg" }).click();
    await expect(page.getByTestId("product-row").filter({ hasText: name })).toContainText("Hay 2,5 kg");
    const created = (await a.get("/products")).find((p: { name: string }) => p.name === name);
    expect(created.unit).toBe("kg");

    // La venta no suma de a uno: pide cuántos kilos.
    await page.goto("/ventas");
    await page.getByRole("button", { name: "Nueva venta" }).click();
    await (await saleChip(page, name)).click();
    await page.getByLabel(`Kilos de ${name}`).fill("0,5");
    await page.getByRole("button", { name: /^Cobrar/ }).click();
    await page.getByTestId("charge-methods").getByRole("button", { name: "Efectivo" }).click();
    await expect(page.getByTestId("sale-row").filter({ hasText: `${name} 0,5 kg` })).toBeVisible();
    const sale: { total: string } = await a.get(`/sales/day/${day}`);
    expect(Number(sale.total)).toBe(4000);

    await page.goto("/productos");
    await expect(page.getByTestId("product-row").filter({ hasText: name })).toContainText("Hay 2 kg");
  } finally {
    await clearDay(a, day);
    const created = (await a.get("/products?include_inactive=true")).find((p: { name: string }) => p.name === name);
    if (created) {
      const moves: { id: number; sale_id?: number | null }[] = await a.get(`/stock/movements?product_id=${created.id}`);
      for (const m of moves) if (!m.sale_id) await a.del(`/stock/movements/${m.id}`).catch(() => {});
      await a.patch(`/products/${created.id}`, { is_active: false });
    }
  }
});

test("código de barras: se asigna al escanear, el ingreso suma y la venta lo agrega", async ({ page, request }) => {
  // Sin cámara en el navegador de los E2E: el código va por el campo para
  // escribirlo (el mismo camino que una pistola lectora con el foco ahí) y por
  // teclas rápidas sin foco, que es la pistola lectora en la venta.
  const stamp = Date.now();
  const code = `E2E${stamp}`;
  const name = `E2E Gaseosa ${stamp}`;
  await page.goto("/productos");
  const a = api(request, await tokenOf(page));
  const product = await a.post("/products", { name, kind: "reventa", cost: 2500 });
  const scannerInput = () => page.getByRole("textbox", { name: "Código", exact: true });
  // El del escáner: Productos tiene además la lupa del buscador, también "Buscar".
  const scanSearch = () => page.locator("button[type=submit]", { hasText: "Buscar" });
  try {
    // 1. Un código desconocido se le pone a un producto que ya existe.
    await page.reload();
    await page.getByRole("button", { name: "Escanear un código" }).click();
    await scannerInput().fill(code);
    await scanSearch().click();
    await expect(page.getByRole("dialog", { name: "Código nuevo" })).toBeVisible();
    await page.getByRole("combobox").click();
    await page.getByRole("option", { name }).click();
    await page.getByRole("button", { name: "Asignar" }).click();

    // 2. Abre el ingreso de ese producto; al guardarlo vuelve la cámara.
    await expect(page.getByRole("dialog", { name: "Entró mercadería" })).toBeVisible();
    await page.getByLabel("Cuántas entraron").fill("12");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByText(`Ingreso cargado: ${name}`)).toBeVisible();
    await page.getByRole("button", { name: "Listo" }).click();
    await expect(page.getByTestId("product-row").filter({ hasText: name })).toContainText("Hay 12");
    const saved: { barcode: string | null } = (await a.get("/products")).find((p: { id: number }) => p.id === product.id);
    expect(saved.barcode).toBe(code);

    // 3. En la venta: con el escáner y con la pistola lectora.
    await page.goto("/ventas?nueva=1");
    // Una lectura que encuentra el producto cierra el escáner y lo deja en la venta.
    await page.getByRole("button", { name: "Escanear", exact: true }).click();
    await scannerInput().fill(code);
    await scanSearch().click();
    await expect(scannerInput()).toHaveCount(0);
    await expect(page.getByTestId("sale-line").filter({ hasText: name })).toContainText("1");
    // Uno que no está deja el escáner abierto con el aviso.
    await page.getByRole("button", { name: "Escanear", exact: true }).click();
    await scannerInput().fill("NO-EXISTE");
    await scanSearch().click();
    await expect(page.getByText("El código NO-EXISTE no está en tus productos")).toBeVisible();
    await page.getByRole("button", { name: "Listo" }).click();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.type(code, { delay: 5 });
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("sale-line").filter({ hasText: name })).toContainText("2");
    await expect(page.getByRole("button", { name: "Cobrar $ 5.000" })).toBeVisible();
    await page.getByRole("button", { name: "Cancelar" }).click();
  } finally {
    const moves: { id: number; sale_id: number | null; expense_entry_id: number | null }[] =
      await a.get(`/stock/movements?product_id=${product.id}`);
    for (const m of moves.filter(x => !x.sale_id && !x.expense_entry_id)) await a.del(`/stock/movements/${m.id}`);
    // Archivado y sin código: el código queda libre y el producto no se borra nunca.
    await a.patch(`/products/${product.id}`, { is_active: false, barcode: null });
  }
});


test("medios de pago: uno propio se ofrece al cobrar y uno apagado no", async ({ page, request }) => {
  const day = businessToday();
  await page.goto("/ventas");
  const a = api(request, await tokenOf(page));
  // El medio propio se reusa entre corridas: no se borran y hay un tope por negocio.
  type M = { id: number; key: string; label: string; is_active: boolean };
  let methods: M[] = await a.get("/payment-methods");
  const own = methods.find(m => m.label === "E2E Cuenta") ?? await a.post("/payment-methods", { label: "E2E Cuenta" });
  await a.patch(`/payment-methods/${own.id}`, { is_active: true });
  const credito = methods.find(m => m.key === "credito")!;
  await a.patch(`/payment-methods/${credito.id}`, { is_active: false });
  const sale = { id: 0 };
  try {
    await page.goto("/ventas?nueva=1");
    await page.getByLabel("Total cobrado").fill("1234");
    await page.getByRole("button", { name: /^Cobrar/ }).click();
    const sheet = page.getByTestId("charge-methods");
    await expect(sheet.getByRole("button", { name: "Crédito" })).toHaveCount(0);
    await sheet.getByRole("button", { name: "E2E Cuenta" }).click();
    await expect(page.getByTestId("sale-row").filter({ hasText: "E2E Cuenta" }).first()).toBeVisible();
    const summary: { tickets: { id: number; payments: { method: string }[] }[] } = await a.get(`/sales/day/${day}`);
    sale.id = summary.tickets.find(t => t.payments.some(p => p.method === own.key))?.id ?? 0;
    expect(sale.id).toBeGreaterThan(0);

    // Configuración: el medio se apaga con su interruptor.
    await page.goto("/settings");
    await page.getByRole("button", { name: /Medios de pago/ }).click();
    await page.getByRole("switch", { name: "E2E Cuenta" }).click();
    await expect(page.getByRole("switch", { name: "E2E Cuenta" })).toHaveAttribute("aria-checked", "false");
    methods = await a.get("/payment-methods");
    expect(methods.find(m => m.id === own.id)?.is_active).toBe(false);
  } finally {
    if (sale.id) await a.del(`/sales/${sale.id}`);
    await a.patch(`/payment-methods/${own.id}`, { is_active: false });
    await a.patch(`/payment-methods/${credito.id}`, { is_active: true });
  }
});

test("cuenta corriente: una venta a cuenta se cobra después en Cuentas corrientes y queda al día", async ({ page, request }) => {
  const stamp = Date.now();
  const day = businessToday();
  const name = `E2E Cliente ${stamp}`;
  await page.goto("/ventas");
  const a = api(request, await tokenOf(page));
  const made: { customer: number; sale: number } = { customer: 0, sale: 0 };
  try {
    // 1. Vender a cuenta: el cliente se crea en el mismo paso, sólo con el nombre.
    await page.goto("/ventas?nueva=1");
    await page.getByLabel("Total cobrado").fill("2500");
    // El cliente no se elige en la venta: sólo cuando se cobra "A cuenta".
    await expect(page.getByTestId("sale-customer")).toHaveCount(0);
    await page.getByRole("button", { name: /^Cobrar/ }).click();
    await page.getByRole("button", { name: "A cuenta", exact: true }).click();
    await page.getByTestId("customer-picker").getByLabel("Nombre del cliente").fill(name);
    await page.getByRole("button", { name: `Crear «${name}»` }).click();
    const account = page.getByTestId("charge-account");
    await expect(account.getByText(name)).toBeVisible();
    await account.getByRole("radio", { name: "En 7 días" }).click();
    await account.getByRole("button", { name: "Dejar a cuenta" }).click();
    await expect(page.getByTestId("sale-row").filter({ hasText: name })).toBeVisible();
    await expect(page.getByTestId("sales-account")).toContainText("Quedó a cuenta");

    const customers: { id: number; name: string; balance: string; next_due: string | null }[] = await a.get("/customers");
    const c = customers.find(x => x.name === name)!;
    made.customer = c.id;
    expect(Number(c.balance)).toBe(2500);
    expect(c.next_due).not.toBeNull();
    const summary: { tickets: { id: number; customer_id: number | null }[] } = await a.get(`/sales/day/${day}`);
    made.sale = summary.tickets.find(t => t.customer_id === c.id)?.id ?? 0;

    // 1b. El vencimiento aparece en el calendario y lleva a la ficha del cliente.
    const due = c.next_due!;
    const now = new Date();
    await page.goto("/calendario");
    if (due.slice(0, 7) !== `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`) {
      await page.getByRole("button", { name: "Mes siguiente" }).click();
    }
    const dueDay = new Date(`${due}T12:00:00`);
    const monthName = dueDay.toLocaleString("es-AR", { month: "long" });
    await page.getByRole("button", { name: new RegExp(`^${dueDay.getDate()} de ${monthName}`) }).click();
    const event = page.getByRole("link").filter({ hasText: name });
    await expect(event).toContainText("Cuenta corriente");
    await expect(event).toContainText("2.500");
    await event.click();
    await expect(page.getByTestId("customer-sheet").getByTestId("customer-balance")).toHaveText(/2\.500$/);
    await page.goto("/ventas");

    // 2. Cobrar en Cuentas corrientes: el monto viene con lo que debe.
    // Navegando dentro de la app (sin recargar), la lista ya trae la deuda y el
    // vencimiento: antes quedaba "Al día" hasta abrir la ficha.
    await page.locator("aside nav").getByRole("link", { name: "Cuentas corrientes" }).click();
    const row = page.getByTestId("customer-row").filter({ hasText: name });
    await expect(row).toContainText("2.500");
    await expect(row).toContainText("Vence el");
    await row.click();
    const sheet = page.getByTestId("customer-sheet");
    await expect(sheet.getByTestId("customer-balance")).toHaveText(/2\.500$/);
    await expect(sheet.getByTestId("customer-archive")).toHaveCount(0);
    await sheet.getByRole("button", { name: "Cobrar" }).click();
    await expect(sheet.getByLabel("¿Cuánto te pagó?")).toHaveValue("2.500");
    await sheet.getByRole("button", { name: "Guardar el pago" }).click();
    await expect(sheet.getByTestId("customer-balance")).toHaveText("Al día");
    await expect(sheet.getByTestId("account-entry")).toHaveCount(2);

    // Cobrado, ya no hay nada que recordar ese mes.
    expect(await a.get(`/customers/due?year=${due.slice(0, 4)}&month=${Number(due.slice(5, 7))}`))
      .not.toContainEqual(expect.objectContaining({ customer_id: c.id }));

    // 3. Al día, se archiva desde la ficha y sale de la lista.
    await sheet.getByTestId("customer-archive").click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByTestId("customer-row").filter({ hasText: name })).toHaveCount(0);
  } finally {
    if (made.customer) {
      const acc: { entries: { kind: string; id: number }[] } = await a.get(`/customers/${made.customer}/account`);
      for (const e of acc.entries) if (e.kind === "pago") await a.del(`/customers/payments/${e.id}`);
    }
    if (made.sale) await a.del(`/sales/${made.sale}`);
    if (made.customer) await a.patch(`/customers/${made.customer}`, { is_active: false });
  }
});

test("nueva venta: el total se escribe hasta que lo vendido tiene precio; después es la suma", async ({ page }) => {
  await page.goto("/ventas?nueva=1");
  const total = page.getByLabel("Total cobrado");
  await total.fill("999");
  await page.getByRole("button", { name: "Anotar qué vendiste" }).click();
  await page.getByLabel("Descripción").fill("Algo suelto");
  await expect(total).toHaveValue("999"); // sin precio, lo anotado queda
  await page.getByLabel("Monto unitario").fill("1.500");
  await expect(total).toHaveValue("1.500");
  await expect(total).not.toBeEditable();
  await expect(page.getByText("La suma de lo que vendiste.")).toBeVisible();
});

test("vender algo que no es un producto sugiere agregarlo", async ({ page, request }) => {
  const name = `E2E Suelto ${Date.now()}`;
  const day = businessToday();
  await page.goto("/ventas");
  const a = api(request, await tokenOf(page));
  await clearDay(a, day);
  let productId: number | undefined;
  const card = page.getByRole("region", { name: "Producto sugerido" }).filter({ hasText: name });
  try {
    // La venta cargada en Ventas ya muestra la sugerencia ahí mismo.
    await page.goto("/ventas?nueva=1");
    await page.getByRole("button", { name: "Anotar qué vendiste" }).click();
    await page.getByLabel("Descripción").fill(name);
    await page.getByLabel("Monto unitario").fill("1.500");
    await page.getByRole("button", { name: /^Cobrar/ }).click();
    await page.getByTestId("charge-methods").getByRole("button", { name: "Efectivo" }).click();
    await expect(card).toBeVisible();
    await expect(card).not.toContainText("$");

    // "Ahora no" vale hasta que se vuelva a vender.
    await card.getByRole("button", { name: "Ahora no" }).click();
    await page.goto("/dashboard");
    await expect(page.getByText("Las de hoy")).toBeVisible();
    await expect(card).toHaveCount(0);
    await a.post("/sales", {
      sale_date: day, lines: [{ description: name, qty: 1, unit_price: 1500 }],
      payments: [{ method: "efectivo", amount: 1500 }],
    });
    await page.reload();

    // El alta se abre con el nombre puesto; el precio lo completa la persona.
    await card.getByRole("button", { name: "Agregar" }).click();
    await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue(name);
    await page.getByLabel(/^Precio de venta/).last().fill("1.500");
    await page.getByRole("button", { name: "Crear", exact: true }).click();
    // El paso que sigue: cuánto hay.
    await expect(page.getByRole("heading", { name: "¿Cuánto hay?" })).toBeVisible();
    await page.getByLabel(/^Cuánt.s quedan/).fill("12");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    // La primera vez que se ajusta, ofrece el aviso de que se está acabando.
    await page.getByLabel("Avisame cuando queden").fill("3");
    await page.getByRole("button", { name: "Avisame", exact: true }).click();
    await expect(card).toHaveCount(0);
    const products: { id: number; name: string; sale_price: string }[] = await a.get("/products");
    const made = products.find(p => p.name === name);
    productId = made?.id;
    expect(Number(made?.sale_price)).toBe(1500);
    await expect.poll(async () => {
      const levels: { product_id: number; on_hand: string }[] = await a.get("/stock");
      return Number(levels.find(l => l.product_id === productId)?.on_hand);
    }).toBe(12);
    const after: { id: number; min_stock: string | null }[] = await a.get("/products");
    expect(Number(after.find(p => p.id === productId)?.min_stock)).toBe(3);
    // El mínimo se cambia (o se pone) después, editando el producto.
    await page.goto("/productos");
    await page.getByText(name).first().click();
    await page.getByRole("dialog", { name }).getByRole("button", { name: "Editar" }).click();
    await expect(page.getByLabel("Avisame cuando queden")).toHaveValue("3");
    await page.getByLabel("Avisame cuando queden").fill("5");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect.poll(async () => {
      const list: { id: number; min_stock: string | null }[] = await a.get("/products");
      return Number(list.find(p => p.id === productId)?.min_stock);
    }).toBe(5);
  } finally {
    await clearDay(a, day);
    if (productId) await a.patch(`/products/${productId}`, { is_active: false });
  }
});

test("compras: reponer lo que se acaba lo lleva a una lista, deja de avisar y la lista se manda por WhatsApp", async ({ page, request }) => {
  const stamp = Date.now();
  const name = `E2E Gaseosa ${stamp}`;
  const first = `E2E Mayorista ${stamp}`;
  const second = `E2E Almacén ${stamp}`;
  await page.goto("/compras");
  const a = api(request, await tokenOf(page));
  // Sin listas viejas: el primer "Reponer" ofrece sólo crear una.
  for (const l of await a.get("/purchase-lists")) await a.del(`/purchase-lists/${l.id}`);
  const product = await a.post("/products", { name, kind: "reventa", cost: 800 });
  await a.patch(`/products/${product.id}`, { min_stock: 5 });
  await a.post("/stock/movements", { product_id: product.id, kind: "compra", qty: 2, movement_date: businessToday() });
  const [y, m] = businessToday().split("-").map(Number);
  const alerted = async () => ((await a.get(`/business/summary/${y}/${m}`)).stock_alerts as { product_id: number }[])
    .some(s => s.product_id === product.id);
  try {
    expect(await alerted()).toBe(true);

    // 1. Reponer: cuánto y una lista nueva.
    await page.reload();
    const running = page.locator("section").filter({ hasText: "Se está acabando" }).locator("div").filter({ hasText: name }).last();
    await running.getByRole("button", { name: "Reponer" }).click();
    await page.getByLabel("Cuántas pedís").fill("12");
    await page.getByLabel("Nombre de la lista").fill(first);
    await page.getByRole("button", { name: "Crear lista y agregar" }).click();
    await expect(page.getByTestId("purchase-list-row").filter({ hasText: first })).toContainText(name);

    let lists: { id: number; name: string; items: { product_id: number | null; description: string | null; qty: string | null }[] }[] = await a.get("/purchase-lists");
    const one = lists.find(l => l.name === first)!;
    expect(one.items).toEqual([expect.objectContaining({ product_id: product.id, qty: "12.000" })]);
    // Está en una lista: Inicio deja de avisar.
    expect(await alerted()).toBe(false);

    // 2. Algo que no es un producto.
    await page.getByTestId("purchase-list-row").filter({ hasText: first }).click();
    await expect(page.getByTestId("purchase-item").filter({ hasText: name })).toContainText("12");
    await page.getByRole("button", { name: "Anotar otra cosa" }).click();
    await page.getByLabel("Qué hay que comprar").fill("Bolsas");
    await page.getByRole("button", { name: `Agregar a ${first}` }).click();
    await expect(page.getByTestId("purchase-item").filter({ hasText: "Bolsas" })).toBeVisible();

    // 3. Mandarla por WhatsApp.
    await page.evaluate(() => { (window as unknown as { __opened: string[] }).__opened = []; window.open = (u?: string | URL) => { (window as unknown as { __opened: string[] }).__opened.push(String(u)); return null; }; });
    await page.getByRole("button", { name: "Mandar por WhatsApp" }).click();
    const opened = decodeURIComponent(await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened[0]));
    expect(opened).toContain("https://wa.me/?text=");
    expect(opened).toContain(`• 12 ${name}`);
    expect(opened).toContain("• Bolsas");

    // 4. Desde otra lista: ya está en la primera, se pasa.
    const other = await a.post("/purchase-lists", { name: second });
    await page.goto(`/compras/${other.id}`);
    await page.getByRole("button", { name: "Agregar productos" }).click();
    await page.getByTestId("purchase-pick").filter({ hasText: name }).click();
    await expect(page.getByText(`Ya está en ${first}.`)).toBeVisible();
    await page.getByRole("radio", { name: `Pasarlo a ${second}` }).click();
    await page.getByRole("button", { name: `Agregar a ${second}` }).click();
    await page.getByRole("button", { name: "Listo" }).click();
    await expect(page.getByTestId("purchase-item").filter({ hasText: name })).toBeVisible();

    lists = await a.get("/purchase-lists");
    expect(lists.find(l => l.name === first)!.items.map(i => i.description)).toEqual(["Bolsas"]);
    expect(lists.find(l => l.name === second)!.items.map(i => i.product_id)).toEqual([product.id]);
    const products: { id: number; purchase_list_id: number | null }[] = await a.get("/products");
    expect(products.find(p => p.id === product.id)!.purchase_list_id).toBe(other.id);
  } finally {
    for (const l of await a.get("/purchase-lists")) await a.del(`/purchase-lists/${l.id}`);
    await a.patch(`/products/${product.id}`, { is_active: false });
  }
});

test("comprar con una lista: se edita, se retoma y al finalizar sube el stock, el costo y queda el egreso", async ({ page, request }) => {
  const stamp = Date.now();
  const name = `E2E Fernet ${stamp}`;
  const listName = `E2E Distribuidora Sur ${stamp}`;
  const fresh = `E2E Alfajor ${stamp}`;
  await page.goto("/compras");
  const a = api(request, await tokenOf(page));
  const product = await a.post("/products", { name, kind: "reventa", cost: 1000 });
  const list = await a.post("/purchase-lists", { name: listName });
  await a.post(`/purchase-lists/${list.id}/items`, { product_id: product.id, qty: 12 });
  await a.post(`/purchase-lists/${list.id}/items`, { description: "Bolsas", qty: 2 });
  const stockOf = async () => Number(((await a.get("/stock")) as { product_id: number; on_hand: string }[])
    .find(l => l.product_id === product.id)?.on_hand ?? 0);
  let expenseId: number | undefined;
  let createdId: number | undefined;
  try {
    // 1. Iniciar: trae lo de la lista con el costo de cada producto.
    await page.goto(`/compras/${list.id}`);
    await page.getByRole("button", { name: "Iniciar compra" }).click();
    await expect(page).toHaveURL(/\/compras\/compra\/\d+/);
    await expect(page.getByLabel(`Costo de ${name}`)).toHaveValue("1.000");
    await page.getByLabel(`Costo de ${name}`).fill("1.100");
    await page.getByLabel("Costo de Bolsas").fill("500");
    // Lo que ya es un producto entra al stock; lo anotado, sólo si se marca.
    await expect(page.getByTestId("purchase-line").filter({ hasText: name }).getByText("Suma al stock")).toBeVisible();
    await page.getByRole("button", { name: "Otra cosa" }).click();
    await page.getByLabel("Qué es").last().fill(fresh);
    await page.getByLabel(`Cantidad de ${fresh}`).fill("6");
    await page.getByLabel(`Costo de ${fresh}`).fill("300");
    await page.getByTestId("purchase-line").last().getByRole("checkbox", { name: "Agregar al stock de ventas" }).click();
    await page.getByRole("button", { name: "Impuesto o recargo" }).click();
    await page.getByLabel("Concepto", { exact: true }).fill("IVA");
    await page.getByLabel("Monto de IVA").fill("2.982");
    await expect(page.getByTestId("purchase-total")).toContainText("18.982");
    await expect(page.getByText("Guardado. Podés salir y seguir después.")).toBeVisible();

    // 2. Salir y retomar: queda en curso y con lo cargado.
    await page.goto("/compras");
    await expect(page.getByTestId("purchase-list-row").filter({ hasText: listName })).toContainText("Compra en curso");
    await page.getByTestId("purchase-list-row").filter({ hasText: listName }).click();
    await expect(page.getByText("Compra en curso")).toBeVisible();
    await page.getByRole("button", { name: "Seguir la compra" }).click();
    await expect(page.getByLabel(`Costo de ${name}`)).toHaveValue("1.100");
    await expect(page.getByTestId("purchase-total")).toContainText("18.982");
    await expect(page.getByTestId("purchase-line").last().getByRole("checkbox")).toHaveAttribute("aria-checked", "true");

    // 3. Finalizar: proveedor nuevo, transferencia, la lista se mantiene.
    await page.getByRole("button", { name: "Finalizar compra" }).click();
    await expect(page.getByTestId("purchase-finish-total")).toContainText("18.982");
    // El detalle está cerrado: sólo el total, y se abre si se quiere.
    await expect(page.getByTestId("purchase-summary")).not.toContainText(fresh);
    await page.getByTestId("purchase-summary").getByRole("button", { name: "Ver detalle" }).click();
    await expect(page.getByTestId("purchase-summary")).toContainText(fresh);
    // Los costos que cambian, juntos: el detalle se abre aparte.
    await expect(page.getByText("1 costo cambia")).toBeVisible();
    await expect(page.getByTestId("purchase-cost-changes")).toHaveCount(0);
    await page.getByRole("button", { name: "Ver detalle" }).click();
    await expect(page.getByTestId("purchase-cost-changes")).toContainText(name);
    // El proveedor arranca en el nombre de la lista, a registrar.
    await expect(page.getByTestId("purchase-payee")).toContainText(listName);
    await expect(page.getByTestId("purchase-payee")).toContainText("Nuevo proveedor");
    await page.getByRole("button", { name: /Datos del comprobante/ }).click();
    await page.getByRole("radio", { name: "Factura A" }).click();
    // El guion se pone solo, y al salir completa con ceros.
    const invoice = page.getByLabel("Punto de venta y número");
    await invoice.pressSequentially("1-1234");
    await invoice.blur();
    await expect(invoice).toHaveValue("0001-00001234");
    await invoice.fill("");
    await invoice.pressSequentially("000100001234");
    await expect(invoice).toHaveValue("0001-00001234");
    // Sin actualizar el costo: queda propuesto en Productos.
    await page.getByRole("switch", { name: "Actualizar el costo" }).click();
    await page.getByRole("button", { name: "Elegir cómo pagaste" }).click();
    await page.getByTestId("purchase-methods").getByRole("button", { name: "Transferencia" }).click();
    await expect(page.getByRole("dialog", { name: "¿Vas a volver a comprar con esta lista?" })).toBeVisible();
    await page.getByTestId("purchase-list-actions").getByRole("button", { name: /Sí, mantenerla/ }).click();
    // Al finalizar vuelve a Compras, con todas las listas.
    await expect(page).toHaveURL(/\/compras$/);
    await expect(page.getByTestId("purchase-list-row").filter({ hasText: listName })).not.toContainText("Compra en curso");

    const entries: { id: number; amount: string; payment_method: string; payee_id: number | null; description: string }[] =
      await a.get(`/expenses/entries?q=${encodeURIComponent(listName)}`);
    const entry = entries.find(e => e.description === listName)!;
    expenseId = entry.id;
    expect(Number(entry.amount)).toBe(18982);
    expect(entry.payment_method).toBe("transferencia");
    expect(entry.payee_id).not.toBeNull();
    expect((entry as unknown as { notes: string }).notes).toContain("Factura A 0001-00001234");
    // La ficha del egreso muestra la compra: proveedor, cómo se pagó, comprobante y lo comprado.
    await page.goto(`/expenses?mes=${businessToday().slice(0, 7)}&abrir=${entry.id}`);
    const sheet = page.getByRole("dialog", { name: listName });
    await expect(sheet).toContainText("Transferencia");
    // El proveedor es el título y el comprobante va a su derecha, no en la tarjeta.
    await expect(sheet.getByRole("heading", { name: listName })).toBeVisible();
    await expect(sheet).not.toContainText("Proveedor");
    await expect(sheet).toContainText("Factura A");
    await expect(sheet).toContainText("0001-00001234");
    await expect(sheet).toContainText(`12 × ${name}`);
    await expect(sheet).toContainText(`6 × ${fresh}`);
    await expect(sheet).toContainText("IVA");
    await page.keyboard.press("Escape");
    // El costo que no se actualizó aparece para revisar en Productos.
    await page.goto("/productos");
    await expect(page.getByTestId("cost-suggestions")).toBeVisible();
    expect(await stockOf()).toBe(12);
    const products: { id: number; name: string; cost: string; kind: string; unit: string }[] = await a.get("/products");
    expect(Number(products.find(p => p.id === product.id)!.cost)).toBe(1000);
    // Lo marcado se creó como producto de reventa, por unidad, con su costo y su stock.
    const created = products.find(p => p.name === fresh)!;
    createdId = created.id;
    expect([created.kind, created.unit, Number(created.cost)]).toEqual(["reventa", "unidad", 300]);
    const levels: { product_id: number; on_hand: string }[] = await a.get("/stock");
    expect(Number(levels.find(l => l.product_id === created.id)?.on_hand)).toBe(6);
    expect(products.some(p => p.name === "Bolsas")).toBe(false);
    const lists: { id: number; items: unknown[]; open_purchase_id: number | null }[] = await a.get("/purchase-lists");
    const after = lists.find(l => l.id === list.id)!;
    expect(after.items).toHaveLength(2);
    expect(after.open_purchase_id).toBeNull();
  } finally {
    if (expenseId) await a.del(`/expenses/entries/${expenseId}`);
    const payees: { id: number; name: string }[] = await a.get("/payees");
    for (const p of payees.filter(p => p.name === listName)) await a.patch(`/payees/${p.id}`, { is_active: false });
    await a.del(`/purchase-lists/${list.id}`);
    await a.patch(`/products/${product.id}`, { is_active: false });
    if (createdId) await a.patch(`/products/${createdId}`, { is_active: false });
  }
});

test("primeros pasos: con una venta aparece el próximo paso, y lo descartado no vuelve", async ({ page, request }) => {
  await page.goto("/dashboard");
  const token = await tokenOf(page);
  const a = api(request, token);
  const day = businessToday();
  // Responde 204, sin cuerpo: `a.post` lo leería como JSON.
  const reset = () => request.post(`${API_URL}/challenges/reset`, { headers: { Authorization: `Bearer ${token}` } });
  await reset();
  const sale = await a.post("/sales", { sale_date: day, payments: [{ method: "efectivo", amount: 1200 }] });
  try {
    await page.reload();
    const card = page.getByTestId("next-step");
    await expect(card).toBeVisible();
    await expect(card.getByText("Tu próximo paso")).toBeVisible();
    const first = await card.locator("h2").innerText();

    await card.getByRole("button", { name: "No", exact: true }).click();
    await page.reload();
    await page.waitForResponse(r => r.url().includes("/challenges/next"));
    await expect(page.getByRole("heading", { name: first })).toHaveCount(0);
  } finally {
    await a.del(`/sales/${sale.id}`);
    await reset();
  }
});
