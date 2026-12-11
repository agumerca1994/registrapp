"""Los primeros pasos de un negocio: rutinas y desafíos, con sus condiciones.

El motor (orden, estados, avisos) está en services/challenges.py; acá sólo
qué se ofrece, cuándo y cuándo está hecho. Los umbrales salen de `PARAMS`.

Las rutinas van primero, en este orden: cierre, "¿Vendiste algo?", gastos,
stock y compras. Los desafíos se escalonan por `min_day` (días desde la
primera venta): los avisos y el WhatsApp desde el primer día, lo demás de a
poco, así no llega todo junto.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from itertools import count
from urllib.parse import quote

from sqlalchemy import and_, exists, func, or_, select

from app.core.config import settings
from app.models.business import (
    PRODUCT_KIND_RESALE, SALE_KIND_CLOSE, SALE_KIND_TICKET, Customer, Payee, PriceList, Product,
    Purchase, PurchaseList, PurchaseListItem, Sale, StockMovement,
)
from app.models.device_token import DeviceToken
from app.models.expense import ExpenseEntry
from app.models.mcp_auth import McpToken
from app.models.user import User
from app.services.challenges import (
    CHALLENGE, OWNER, PARAMS, ROUTINE, STAFF, Catalog, Ctx, Offer, Step,
)
from app.services.clock import AR_TZ, BUSINESS_DAY_CUTOFF_HOUR

PURCHASE_DONE = "done"
WA_EXAMPLE = "vendí 3 empanadas 4500"
WEEKDAYS = ("lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo")


# ── Lo que se consulta ─────────────────────────────────────────────────────

async def _first_sale_day(c: Ctx):
    return await c.memo("first_sale", lambda: c.db.scalar(
        select(func.min(Sale.sale_date)).where(Sale.tenant_id == c.tenant_id)))


async def day_index(c: Ctx) -> int:
    first = await _first_sale_day(c)
    return -1 if first is None else (c.today - first).days


def _manual_movement():
    """Un movimiento de stock cargado a mano: producción, conteo, merma o un
    ingreso que no salió de una compra (`compra` sin gasto)."""
    return or_(StockMovement.kind.in_(("produccion", "ajuste", "merma")),
               and_(StockMovement.kind == "compra", StockMovement.expense_entry_id.is_(None)))


async def _today(c: Ctx) -> dict:
    async def load():
        tickets, last = (await c.db.execute(
            select(func.count(Sale.id), func.max(Sale.created_at)).where(
                Sale.tenant_id == c.tenant_id, Sale.sale_date == c.today, Sale.kind == SALE_KIND_TICKET))).one()
        closes = {d for d in (await c.db.scalars(select(Sale.sale_date).where(
            Sale.tenant_id == c.tenant_id, Sale.kind == SALE_KIND_CLOSE,
            Sale.sale_date.in_((c.today, c.today - timedelta(days=1)))))).all()}
        return {"tickets": tickets or 0, "last": last,
                "closed": c.today in closes, "closed_yesterday": (c.today - timedelta(days=1)) in closes}
    return await c.memo("today", load)


async def _exists(c: Ctx, key: str, stmt) -> bool:
    return await c.memo(key, lambda: c.db.scalar(select(exists(stmt))))


async def load_hours(c: Ctx) -> None:
    """El horario del negocio: el fijo, o el que sale de las ventas cuando hay suficientes.

    De las horas en que se cargaron los tickets de las últimas semanas, la
    apertura es la hora del 10% más temprano y el cierre la del 90%, más una.
    """
    since = c.now - timedelta(days=PARAMS["hours_window_days"])
    stamps = (await c.db.scalars(select(Sale.created_at).where(
        Sale.tenant_id == c.tenant_id, Sale.kind == SALE_KIND_TICKET, Sale.created_at >= since))).all()
    if len(stamps) < PARAMS["hours_min_tickets"]:
        return
    hours = []
    for t in stamps:
        local = t.replace(tzinfo=timezone.utc).astimezone(AR_TZ)
        h = local.hour + local.minute / 60
        hours.append(h + 24 if h < BUSINESS_DAY_CUTOFF_HOUR else h)
    hours.sort()
    open_h = int(hours[len(hours) // 10])
    close_h = int(hours[(len(hours) * 9) // 10]) + 1
    c.open_hour = min(max(open_h, 6), 14)
    c.close_hour = min(max(close_h, c.open_hour + 4), 28)


def _hhmm(dt: datetime) -> str:
    return dt.replace(tzinfo=timezone.utc).astimezone(AR_TZ).strftime("%H:%M")


# ── Rutinas ───────────────────────────────────────────────────────────────

async def _offer_close(c: Ctx) -> Offer | None:
    t = await _today(c)
    if t["closed"]:
        return None
    first = await _first_sale_day(c)
    # Arranque del día: si ayer quedó sin cierre y todavía no se vendió nada hoy.
    if (c.in_hours and c.hour < c.open_hour + PARAMS["morning_hours"] and t["tickets"] == 0
            and not t["closed_yesterday"] and first is not None and first < c.today):
        day = (c.today - timedelta(days=1)).isoformat()
        return Offer(title="¿Cómo te fue ayer?",
                     body="Ayer quedó sin cierre. Contá lo que entró y cargalo, así el día queda completo.",
                     href=f"/ventas?cerrar=1&dia={day}")
    if c.after_close:
        if t["tickets"] == 0:
            return None
        return Offer(body="Terminó el día. Contá la caja y cargá el cierre: ahí ves si cerró con lo vendido.")
    if not c.in_hours:
        return None
    idle_since = t["last"] or c.hour_today_utc(c.open_hour)
    if c.now - idle_since >= timedelta(hours=PARAMS["idle_close_hours"]):
        if t["tickets"]:
            return Offer(body=f"Desde las {_hhmm(t['last'])} no cargaste ventas. Si ya cerraste, contá la caja y cargá el cierre.")
        return Offer(body="Hoy no cargaste ventas. Si vendiste, cargá el total del día en el cierre.")
    return None


async def _done_close(c: Ctx, since: datetime) -> bool:
    return await _exists(c, "close_since", select(Sale.id).where(
        Sale.tenant_id == c.tenant_id, Sale.kind == SALE_KIND_CLOSE, Sale.created_at >= since))


async def _offer_sold(c: Ctx) -> Offer | None:
    if not c.in_hours or c.hour < c.open_hour + PARAMS["idle_ask_hours"]:
        return None
    t = await _today(c)
    if t["closed"]:
        return None
    idle_since = t["last"] or c.hour_today_utc(c.open_hour)
    if c.now - idle_since < timedelta(hours=PARAMS["idle_ask_hours"]):
        return None
    return Offer()


async def _done_sold(c: Ctx, since: datetime) -> bool:
    return await _exists(c, "sale_since", select(Sale.id).where(
        Sale.tenant_id == c.tenant_id, Sale.created_at >= since))


async def _offer_expenses(c: Ctx) -> Offer | None:
    days = PARAMS["no_expense_days"]
    first = await _first_sale_day(c)
    if first is None or (c.today - first).days < days:
        return None
    recent = await _exists(c, "expense_recent", select(ExpenseEntry.id).where(
        ExpenseEntry.tenant_id == c.tenant_id, ExpenseEntry.created_at >= c.now - timedelta(days=days)))
    if recent:
        return None
    return Offer(body=f"Hace {days} días que no cargás un gasto. ¿Pagaste mercadería, el alquiler o algún servicio?")


async def _done_expenses(c: Ctx, since: datetime) -> bool:
    return await _exists(c, "expense_since", select(ExpenseEntry.id).where(
        ExpenseEntry.tenant_id == c.tenant_id, ExpenseEntry.created_at >= since))


async def _offer_stock(c: Ctx) -> Offer | None:
    weekday = c.today.weekday()
    if weekday not in PARAMS["stock_weekdays"]:
        return None
    tracked = await _exists(c, "tracked", select(Product.id).where(
        Product.tenant_id == c.tenant_id, Product.is_active.is_(True), Product.track_stock.is_(True)))
    if not tracked:
        return None
    last = await c.memo("last_manual", lambda: c.db.scalar(select(func.max(StockMovement.created_at)).where(
        StockMovement.tenant_id == c.tenant_id, _manual_movement())))
    sold = select(Sale.id).where(Sale.tenant_id == c.tenant_id, Sale.kind == SALE_KIND_TICKET)
    if last is not None:
        sold = sold.where(Sale.created_at > last)
    if not await _exists(c, "sold_since_count", sold):
        return None
    return Offer(body=f"Es {WEEKDAYS[weekday]}: contá lo que te queda y ajustá el stock, "
                      "así lo que se acaba te avisa a tiempo.")


async def _done_stock(c: Ctx, since: datetime) -> bool:
    return await _exists(c, "manual_since", select(StockMovement.id).where(
        StockMovement.tenant_id == c.tenant_id, _manual_movement(), StockMovement.created_at >= since))


async def _offer_restock(c: Ctx) -> Offer | None:
    days = PARAMS["restock_days"]
    first = await _first_sale_day(c)
    if first is None or (c.today - first).days < days:
        return None
    since = c.now - timedelta(days=days)
    sold = await _exists(c, "sold_recent", select(Sale.id).where(
        Sale.tenant_id == c.tenant_id, Sale.created_at >= since))
    came_in = await _exists(c, "stock_in_recent", select(StockMovement.id).where(
        StockMovement.tenant_id == c.tenant_id, StockMovement.kind == "compra", StockMovement.created_at >= since))
    bought = await _exists(c, "purchase_recent", select(Purchase.id).where(
        Purchase.tenant_id == c.tenant_id, Purchase.created_at >= since))
    if not sold or came_in or bought:
        return None
    return Offer(body=f"Hace {days} días que vendés y no entró mercadería. "
                      "¿Armamos la lista de compras con lo que más vendiste?")


async def _done_restock(c: Ctx, since: datetime) -> bool:
    return (await _exists(c, "list_since", select(PurchaseList.id).where(
        PurchaseList.tenant_id == c.tenant_id, PurchaseList.created_at >= since))
        or await _exists(c, "purchase_since", select(Purchase.id).where(
            Purchase.tenant_id == c.tenant_id, Purchase.created_at >= since)))


# ── Desafíos ──────────────────────────────────────────────────────────────
# El motor mira primero si están hechos, así que la condición sólo dice si ya
# corresponde ofrecerlo.

async def _yes(c: Ctx) -> Offer:
    return Offer()


async def _done_push(c: Ctx) -> bool:
    return await _exists(c, "device", select(DeviceToken.id).where(DeviceToken.user_id == c.user_id))


async def _done_whatsapp(c: Ctx) -> bool:
    return bool(c.user.whatsapp_phone)


async def _offer_wa_sale(c: Ctx) -> Offer | None:
    if not c.user.whatsapp_phone:
        return None
    number = "".join(ch for ch in settings.WA_BOT_NUMBER if ch.isdigit())
    if number:
        return Offer(href=f"https://wa.me/{number}?text={quote(WA_EXAMPLE)}")
    return Offer(action="copy", copy_text=WA_EXAMPLE, cta="Copiar el ejemplo",
                 body=f"Escribile al chat de tood algo como «{WA_EXAMPLE}» y queda cargada. Copiá el ejemplo y pegalo ahí.")


async def _done_wa_sale(c: Ctx) -> bool:
    return await _exists(c, "wa_sale", select(Sale.id).where(
        Sale.tenant_id == c.tenant_id, Sale.user_id == c.user_id, Sale.source == "whatsapp"))


_has_ids = count()


def _has(model, *where):
    """¿Hay alguna fila de este negocio que cumpla esto? (cada una con su lugar en la memoria)."""
    key = f"has_{next(_has_ids)}"

    async def f(c: Ctx) -> bool:
        return await _exists(c, key, select(model.id).where(model.tenant_id == c.tenant_id, *where))
    return f


def _offer_if(*conds):
    """Se ofrece si se cumplen todas (funciones async que devuelven bool)."""
    async def f(c: Ctx) -> Offer | None:
        for cond in conds:
            if not await cond(c):
                return None
        return Offer()
    return f


_has_product = _has(Product, Product.is_active.is_(True))
_has_tracked = _has(Product, Product.is_active.is_(True), Product.track_stock.is_(True))
_has_cost = _has(Product, Product.is_active.is_(True), Product.cost.is_not(None))
_has_resale = _has(Product, Product.is_active.is_(True), Product.kind == PRODUCT_KIND_RESALE)
_has_expense = _has(ExpenseEntry)
_has_price_list = _has(PriceList, PriceList.is_active.is_(True))


async def _done_product(c: Ctx) -> bool:
    return await _has(Product)(c)


async def _done_stock_first(c: Ctx) -> bool:
    return await _exists(c, "manual_any", select(StockMovement.id).where(
        StockMovement.tenant_id == c.tenant_id, _manual_movement()))


async def _done_min(c: Ctx) -> bool:
    return await _has(Product, Product.min_stock.is_not(None))(c)


async def _offer_purchase(c: Ctx) -> Offer | None:
    list_id = await c.db.scalar(select(PurchaseListItem.list_id).where(
        PurchaseListItem.tenant_id == c.tenant_id).order_by(PurchaseListItem.id).limit(1))
    return None if list_id is None else Offer(href=f"/compras/{list_id}")


async def _done_purchase(c: Ctx) -> bool:
    return await _has(Purchase, Purchase.status == PURCHASE_DONE)(c)


async def _offer_catalog(c: Ctx) -> Offer | None:
    pl = await c.db.scalar(select(PriceList.id).where(
        PriceList.tenant_id == c.tenant_id, PriceList.is_active.is_(True))
        .order_by(PriceList.is_default.desc(), PriceList.id).limit(1))
    return None if pl is None else Offer(href=f"/precios/{pl}")


async def _done_catalog(c: Ctx) -> bool:
    return await _has(PriceList, PriceList.catalog_token.is_not(None))(c)


async def _offer_codes(c: Ctx) -> Offer | None:
    count = await c.db.scalar(select(func.count(Product.id)).where(
        Product.tenant_id == c.tenant_id, Product.is_active.is_(True), Product.kind == PRODUCT_KIND_RESALE))
    return Offer() if (count or 0) >= 5 else None


async def _done_codes(c: Ctx) -> bool:
    return await _has(Product, or_(Product.barcode.is_not(None), Product.photo_rev.is_not(None)))(c)


async def _done_team(c: Ctx) -> bool:
    count = await c.db.scalar(select(func.count(User.id)).where(
        User.tenant_id == c.tenant_id, User.deleted_at.is_(None)))
    return (count or 0) > 1


async def _done_assistant(c: Ctx) -> bool:
    return await _has(McpToken)(c)


def _routine(key, audience, title, body, cta, offer, done, href=None, action=None) -> Step:
    return Step(key=key, kind=ROUTINE, audience=audience, min_day=0, title=title, body=body, cta=cta,
                offer=offer, done=done, href=href, action=action)


def _challenge(key, audience, day, title, body, cta, offer, done, href=None, action=None) -> Step:
    return Step(key=key, kind=CHALLENGE, audience=audience, min_day=day, title=title, body=body, cta=cta,
                offer=offer, done=done, href=href, action=action)


STEPS: list[Step] = [
    # Rutinas: arman el hábito y no vuelven una vez hechas.
    _routine("cierre", STAFF, "Cerrá la caja", "Contá la caja y cargá el cierre del día.", "Hacer el cierre",
             _offer_close, _done_close, href="/ventas?cerrar=1"),
    _routine("vendiste", STAFF, "¿Vendiste algo?",
             "Pasó un rato sin ventas cargadas. Si vendiste algo, anotalo ahora y no se te pasa.", "Cargar una venta",
             _offer_sold, _done_sold, href="/ventas?nueva=1"),
    _routine("gastos", OWNER, "¿Pagaste algo estos días?", "Cargá tus gastos para ver cuánto ganaste de verdad.",
             "Cargar un gasto", _offer_expenses, _done_expenses, href="/expenses?nuevo=1"),
    _routine("ajuste", OWNER, "Ajustá el stock", "Contá lo que te queda y ajustá el stock.", "Ir a Productos",
             _offer_stock, _done_stock, href="/productos"),
    _routine("compras", OWNER, "¿Vamos de compras?", "Armá la lista de compras con lo que más vendiste.",
             "Armar la lista", _offer_restock, _done_restock, action="compras"),

    # Desafíos, escalonados por día.
    _challenge("avisos", STAFF, 0, "Activá los avisos",
               "Así te aviso cuándo cerrar la caja, lo que se acaba y lo que vence. Es un toque.", "Activar",
               _yes, _done_push, action="push"),
    _challenge("whatsapp", STAFF, 0, "Vinculá tu WhatsApp",
               "Cargá ventas, gastos y el cierre mandando un mensaje, sin abrir la app.", "Vincular",
               _yes, _done_whatsapp, href="/settings#whatsapp"),
    _challenge("venta_whatsapp", STAFF, 0, "Cargá una venta por WhatsApp",
               f"Mandale al chat de tood algo como «{WA_EXAMPLE}» y queda cargada.", "Abrir el chat",
               _offer_wa_sale, _done_wa_sale),
    _challenge("producto", OWNER, 1, "Cargá tu primer producto",
               "Con el nombre y el precio, la próxima venta se carga tocándolo.", "Nuevo producto",
               _yes, _done_product, href="/productos?nuevo=1"),
    _challenge("gasto", OWNER, 1, "Cargá un gasto",
               "Mercadería, alquiler, la luz: con los gastos, Inicio te muestra cuánto ganaste de verdad.",
               "Cargar un gasto", _yes, _has_expense, href="/expenses?nuevo=1"),
    _challenge("stock", OWNER, 1, "Cargá cuánto tenés",
               "Sumá lo que tenés de un producto y cada venta lo va descontando sola.", "Cargar stock",
               _offer_if(_has_product), _done_stock_first, href="/productos?entro=1"),
    _challenge("minimo", OWNER, 3, "Que te avise cuando se acaba",
               "En Editar producto, poné cuántas unidades son pocas y te aviso en Inicio.", "Ir a Productos",
               _offer_if(_has_tracked), _done_min, href="/productos"),
    _challenge("lista_precios", OWNER, 3, "Armá tu lista de precios",
               "Elegí cuánto le ganás al costo y la app calcula el precio de cada producto.", "Crear la lista",
               _offer_if(_has_cost), _has_price_list, href="/precios?primera=1"),
    _challenge("proveedor", OWNER, 3, "Registrá a un proveedor",
               "Así sabés cuánto le pagás a cada uno por mes.", "Nuevo proveedor",
               _offer_if(_has_expense), _has(Payee), href="/proveedores?nuevo=1"),
    _challenge("lista_compras", OWNER, 3, "Armá una lista de compras",
               "Anotá lo que hay que reponer y mandala por WhatsApp a quien te vende.", "Nueva lista",
               _offer_if(_has_resale), _has(PurchaseList), href="/compras?nueva=1"),
    _challenge("compra", OWNER, 3, "Comprá con tu lista",
               "Tocá Iniciar compra: al terminar se cargan el gasto y el stock de una.", "Ir a la lista",
               _offer_purchase, _done_purchase),
    _challenge("catalogo", OWNER, 7, "Compartí tu catálogo",
               "Un link con tus productos y precios para mandar por WhatsApp. Te piden directo desde ahí.",
               "Compartir", _offer_catalog, _done_catalog),
    _challenge("a_cuenta", OWNER, 7, "¿Le fiás a alguien?",
               "Anotá lo que te deben y la app te avisa el día que vence.", "Nuevo cliente",
               _yes, _has(Customer), href="/cuentas?nuevo=1"),
    _challenge("codigo", OWNER, 7, "Ponele código o foto a tus productos",
               "Con el código, vender es escanear. Con la foto, se reconocen de un vistazo.", "Ir a Productos",
               _offer_codes, _done_codes, href="/productos"),
    _challenge("equipo", OWNER, 7, "Sumá a alguien del equipo",
               "Pasale el código de tu negocio y carga ventas desde su celular.", "Ver el código",
               _yes, _done_team, href="/settings"),
    _challenge("asistente", OWNER, 7, "Preguntale a tu asistente de IA",
               "Conectá tood a tu asistente y preguntale cómo te fue o qué conviene reponer.", "Ver cómo",
               _yes, _done_assistant, href="/conectar"),
]


CATALOG = Catalog(steps=STEPS, day_index=day_index, prepare=load_hours)
