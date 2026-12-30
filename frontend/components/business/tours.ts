import type { Step } from "react-joyride";

/**
 * Las guías del negocio. Cada una explica la pantalla o el formulario donde vive
 * y arranca la primera vez que se abre (ver ProductTour, que pone el globo).
 *
 * Muestran lo que hay en pantalla en el orden en que se mira, y lo mismo en el
 * celular que en la compu: sin `placement`, el globo se ubica solo. Un paso que
 * depende de los datos se agrega sólo si el dato está, porque Joyride se queda
 * esperando un destino que no existe. Por eso esos son funciones.
 *
 * Los tourId son parte de la guía: Configuración los reinicia con
 * BUSINESS_TOUR_IDS y e2e/auth.setup.ts los marca como vistos. Un tourId nuevo
 * va en las dos listas, y cambiarlo le vuelve a mostrar la guía a quien ya la vio.
 * Tarjetas y Calendario tienen sus pasos en su propia pantalla, con su tourId de acá.
 */

const step = (target: string, title: string, content: string): Step => ({
  target: `[data-tour='${target}']`,
  title,
  content,
  skipBeacon: true,
});

// El + de la barra en el celular, o el flotante de la pantalla en la compu
// (y en el celular de un empleado, que no tiene el de la barra): ProductTour
// toma el que se ve.
const addStep = (fab: string, title: string, content: string): Step => ({
  ...step(fab, title, content),
  target: `[data-tour='nav-add'], [data-tour='${fab}']`,
});

export const homeIntroSteps = ({ hasStock }: { hasStock: boolean }): Step[] => [
  step("home-today", "Lo de hoy", "Lo que vendiste en el día. Hasta las 5 de la mañana sigue contando como el día anterior."),
  ...(hasStock ? [step("home-stock", "Para resolver", "Lo que quedó en negativo o llegó al mínimo. Una venta nunca se frena por falta de stock: te avisamos acá.")] : []),
  step("home-shortcuts", "A un toque", "Lo que más se usa después de vender, sin pasar por el menú."),
  step("home-result", "El resultado del mes", "Ventas menos egresos, por la fecha en que sale la plata. En Ver detalle está la cuenta."),
  addStep("home-add", "Agregar", "Con el + cargás una venta desde cualquier pantalla."),
];

/**
 * Después de la primera venta del negocio (desde la bienvenida): qué mirar en
 * Inicio ahora que hay algo, y cómo cargar la próxima. Reemplaza a la de Inicio.
 */
export const homeFirstSaleSteps = ({ today }: { today: boolean }): Step[] => [
  step("home-today", "Lo vendido hoy", today
    ? "Acá ves lo que vas vendiendo en el día. Hasta las 5 de la mañana sigue contando como el día anterior."
    : "Acá ves lo que vas vendiendo en el día. La venta que cargaste no es de hoy: la encontrás en el mes, más abajo."),
  step("home-result", "El resultado del mes", "Lo que vendiste menos lo que gastaste en el mes. En Ver detalle está la cuenta."),
  step("home-breakdowns", "Cómo te fue", "Cómo te pagaron, lo que más se vendió y en qué se fue la plata, a medida que cargás."),
  step("home-shortcuts", "A un toque", "Productos, cuentas corrientes, calendario y precios, sin pasar por el menú."),
  addStep("home-add", "Tu próxima venta", "Cuando vendas otra cosa, tocá el + y cargala."),
];

export const salesIntroSteps = ({ hasTickets }: { hasTickets: boolean }): Step[] => [
  step("sales-day", "El día", "Con las flechas vas a otro día, por si te faltó cargar algo."),
  step("sales-close", "El cierre", "Cerrá el día contando cuánto hay en la caja. Se precarga con las ventas de cada medio y el día pasa a sumar lo contado."),
  ...(hasTickets ? [step("sales-list", "Las ventas del día", "Tocá una para ver el detalle, corregirla o eliminarla.")] : []),
  addStep("sales-add", "Nueva venta", "Con el + cargás una venta: primero los productos, después cómo se cobró."),
];

export const saleFormSteps = ({ hasProducts }: { hasProducts: boolean }): Step[] => [
  step("sale-total", "Lo que cobraste", hasProducts
    ? "Se llena solo con los productos. Si hiciste un descuento o redondeaste, escribilo: lo cobrado es lo que cuenta."
    : "Poné el total. Cuando cargues productos, los vas a poder vender con un toque."),
  ...(hasProducts ? [step("sale-products", "Los productos", "Tocá lo que vendiste para sumarlo. Están los 6 que más vendés; los demás, con la lupa. Si no está, usá Anotar qué vendiste.")] : []),
  step("sale-save", "Cobrar", "Te pregunta cómo te pagaron y suma la venta al día. Si fueron dos medios, tocá Dividir el pago. Los medios se eligen en Configuración."),
];

export const closeFormSteps = ({ hasUnits }: { hasUnits: boolean }): Step[] => [
  step("close-counted", "Lo que contaste", "Lo que hay en cada medio de pago. Si contaste menos de lo vendido, te dice cuánto falta."),
  ...(hasUnits ? [step("close-units", "Las unidades", "Lo que salió en el día, para el stock. Lo que ya restaron las ventas no se resta dos veces.")] : []),
  step("close-save", "Cerrar el día", "El total del día pasa a ser lo contado. Después lo podés editar."),
];

export const productsIntroSteps = ({ canEdit }: { canEdit: boolean }): Step[] => [
  step("products-list", "Lo que hay", "Cuánto queda y el precio de lista. Tocá un producto para contar lo que queda, cargar merma, ver sus movimientos o editarlo."),
  step("products-scan", "Escanear", "Con la cámara leés el código del envase y cargás lo que entró."),
  addStep("products-add", "Entró mercadería", canEdit
    ? "Con el + sumás lo que entró o lo que hiciste. Si el producto no existe, lo creás en el mismo paso."
    : "Con el + sumás lo que entró o lo que hiciste."),
];

export const PRODUCT_FORM_STEPS: Step[] = [
  step("product-name", "El nombre", "No se puede repetir. Es lo que vas a tocar para vender. Al lado, una foto si querés."),
  step("product-kind", "Elaborado o reventa", "Elaborado es lo que hacés vos. Reventa, lo que comprás hecho y vendés igual."),
  step("product-price", "El precio", "Lo de reventa lleva su costo, y el precio de venta sale de tus listas en Precios. Un elaborado puede llevar directo su precio de venta."),
  step("product-save", "Guardar", "Queda listo para venderlo desde Ventas."),
];

export const PAYEES_INTRO_STEPS: Step[] = [
  step("payees-filter", "Todos en una lista", "Filtrá por proveedores o por empleados."),
  step("payees-list", "Cuánto se le pagó", "Tocá el nombre para editarlo, y el monto del mes para ver sus gastos."),
  addStep("payees-add", "Sumar a alguien", "Después lo elegís al cargar un gasto, y su categoría habitual se completa sola."),
];

export const EXPENSE_BUSINESS_STEPS: Step[] = [
  step("expense-payee", "A quién le pagaste", "Si tiene categoría habitual, se completa sola."),
  step("expense-stock", "¿Entra al stock?", "Si compraste mercadería para vender (como 12 Coca-Cola), elegí Sí y cargá productos y cantidades. La materia prima no va acá."),
  step("expense-save", "Guardar", "Queda en Egresos, y si entra al stock, también en tus productos."),
];

export const EXPENSES_BUSINESS_INTRO_STEPS: Step[] = [
  step("expenses-filter", "Encontrar un gasto", "Hoy muestra sólo lo de hoy. Con la lupa buscás por descripción o categoría, y con Personalizado filtrás por fecha, categoría o medio de pago."),
  addStep("expenses-add", "Nuevo egreso", "Monto, categoría y, si corresponde, proveedor o empleado. Si es mercadería para vender, también entra al stock."),
];

export const BUSINESS_TOUR_IDS = [
  "sales-intro", "sale-form", "close-form",
  "products-intro", "product-form",
  "payees-intro",
  "expense-business",
  "home-intro", "cards-intro", "calendar-intro", "expenses-business-intro",
];
