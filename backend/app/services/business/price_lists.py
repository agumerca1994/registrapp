"""Listas de precios de un negocio.

Una lista es una regla sobre el costo, no una tabla para llenar a mano: el
precio de un producto es su costo más el margen de la lista, redondeado hacia
arriba al múltiplo que diga la lista. Las excepciones son por producto
(`PriceListItem`): un precio fijo que le gana a la regla, o quedar afuera.

Un producto con precio de venta propio (`pricing = 'precio'`, un elaborado) no
sigue la regla: vale ese precio en todas las listas, salvo un precio fijo.

Todo precio que propone la app (la venta, el bot, el conector) sale de
`prices_for`: un solo cálculo, así ninguno muestra un número distinto.
"""
from __future__ import annotations

from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.business import PRICING_PRICE, PriceList, PriceListItem, Product
from app.services.business.common import name_and_key

ROUNDINGS = (0, 10, 50, 100, 500, 1000)
MAX_LISTS = 20
CENT = Decimal("0.01")


def compute_price(cost: Decimal | None, markup_pct: Decimal, rounding: int) -> Decimal | None:
    """Costo × (1 + margen), hacia arriba al múltiplo de `rounding`. Sin costo, sin precio.
    Gemelo de `listPrice` en `frontend/lib/price-lists.ts`: si cambia uno, cambia el otro."""
    if cost is None:
        return None
    raw = Decimal(cost) * (1 + Decimal(markup_pct) / 100)
    if rounding:
        r = Decimal(rounding)
        return ((raw / r).to_integral_value(rounding=ROUND_CEILING) * r).quantize(CENT)
    return raw.quantize(CENT, rounding=ROUND_HALF_UP)


def _check(markup_pct: Decimal | None, rounding: int | None) -> None:
    if markup_pct is not None and not (Decimal(-100) < Decimal(markup_pct) <= Decimal(10000)):
        raise HTTPException(422, "El margen tiene que ser mayor a -100% y hasta 10.000%")
    if rounding is not None and rounding not in ROUNDINGS:
        raise HTTPException(422, f"El redondeo tiene que ser uno de: {', '.join(map(str, ROUNDINGS))}")


async def get_default(db: AsyncSession, tenant_id: int) -> PriceList | None:
    return await db.scalar(select(PriceList).where(PriceList.tenant_id == tenant_id, PriceList.is_default.is_(True)))


async def ensure_default(db: AsyncSession, tenant_id: int) -> PriceList:
    """La "General", la primera vez que se piden las listas: margen 0, o sea al costo."""
    default = await get_default(db, tenant_id)
    if default is not None:
        return default
    default = PriceList(tenant_id=tenant_id, name="General", name_key="general", is_default=True,
                        markup_pct=Decimal(0), rounding=0)
    db.add(default)
    await db.flush()
    return default


async def list_lists(db: AsyncSession, tenant_id: int, *, include_inactive: bool = False) -> list[PriceList]:
    await ensure_default(db, tenant_id)
    q = select(PriceList).where(PriceList.tenant_id == tenant_id)
    if not include_inactive:
        q = q.where(PriceList.is_active.is_(True))
    return list((await db.scalars(q.order_by(PriceList.is_default.desc(), PriceList.name_key))).all())


async def assert_owns_list(db: AsyncSession, tenant_id: int, list_id: int) -> PriceList:
    pl = await db.get(PriceList, list_id)
    if pl is None or pl.tenant_id != tenant_id:
        raise HTTPException(404, "Lista de precios no encontrada")
    return pl


async def _assert_name_free(db: AsyncSession, tenant_id: int, key: str, exclude_id: int | None = None) -> None:
    q = select(PriceList.id).where(PriceList.tenant_id == tenant_id, PriceList.name_key == key)
    if exclude_id is not None:
        q = q.where(PriceList.id != exclude_id)
    if await db.scalar(q) is not None:
        raise HTTPException(409, "Ya hay una lista con ese nombre")


async def create_list(db: AsyncSession, tenant_id: int, *, name: str, markup_pct: Decimal = Decimal(0),
                      rounding: int = 0, is_default: bool = False) -> PriceList:
    name, key = name_and_key(name)
    _check(markup_pct, rounding)
    await ensure_default(db, tenant_id)
    # Cuentan las activas: una archivada no se usa, y si contara, archivar no liberaría lugar.
    count = len(await list_lists(db, tenant_id))
    if count >= MAX_LISTS:
        raise HTTPException(409, f"Hasta {MAX_LISTS} listas activas por negocio")
    await _assert_name_free(db, tenant_id, key)
    pl = PriceList(tenant_id=tenant_id, name=name, name_key=key, markup_pct=markup_pct, rounding=rounding)
    db.add(pl)
    await db.flush()
    if is_default:
        await set_default(db, pl)
    return pl


async def set_default(db: AsyncSession, pl: PriceList) -> PriceList:
    if not pl.is_active:
        raise HTTPException(409, "Una lista archivada no puede ser la predeterminada")
    await db.execute(update(PriceList).where(PriceList.tenant_id == pl.tenant_id, PriceList.id != pl.id)
                     .values(is_default=False))
    await db.flush()
    pl.is_default = True
    await db.flush()
    return pl


async def update_list(db: AsyncSession, pl: PriceList, updates: dict) -> PriceList:
    if "name" in updates and updates["name"] is not None:
        name, key = name_and_key(updates["name"])
        await _assert_name_free(db, pl.tenant_id, key, exclude_id=pl.id)
        pl.name, pl.name_key = name, key
    _check(updates.get("markup_pct"), updates.get("rounding"))
    if updates.get("markup_pct") is not None:
        pl.markup_pct = updates["markup_pct"]
    if updates.get("rounding") is not None:
        pl.rounding = updates["rounding"]
    if updates.get("is_active") is False:
        if pl.is_default:
            raise HTTPException(409, "La predeterminada no se archiva: elegí otra primero")
        pl.is_active = False
    elif updates.get("is_active") is True and not pl.is_active:
        if len(await list_lists(db, pl.tenant_id)) >= MAX_LISTS:
            raise HTTPException(409, f"Hasta {MAX_LISTS} listas activas: archivá otra primero")
        pl.is_active = True
    await db.flush()
    if updates.get("is_default"):
        await set_default(db, pl)
    return pl


async def set_item(db: AsyncSession, pl: PriceList, product: Product, *, price: Decimal | None,
                   excluded: bool) -> PriceListItem | None:
    """Fija el precio de un producto en una lista, lo saca, o lo vuelve a la regla
    (sin precio y sin excluir: la fila se borra)."""
    if price is not None and price < 0:
        raise HTTPException(422, "El precio no puede ser negativo")
    item = await db.get(PriceListItem, (pl.id, product.id))
    if price is None and not excluded:
        if item is not None:
            await db.delete(item)
            await db.flush()
        return None
    if item is None:
        item = PriceListItem(price_list_id=pl.id, product_id=product.id, tenant_id=pl.tenant_id)
        db.add(item)
    item.price, item.excluded = (None if excluded else price), excluded
    await db.flush()
    return item


async def set_excluded(db: AsyncSession, pl: PriceList, product_ids: set[int]) -> None:
    """Deja afuera de la lista exactamente estos productos, y vuelve a poner los demás.

    Sacar un producto con precio fijo no borra ese precio: si vuelve, vuelve con él.
    Por eso acá sólo cambia la marca, a diferencia de `set_item`."""
    if product_ids:
        found = set((await db.scalars(select(Product.id).where(
            Product.tenant_id == pl.tenant_id, Product.id.in_(product_ids)))).all())
        if found != product_ids:
            raise HTTPException(404, "Producto no encontrado")
    items = await items_of(db, pl)
    for pid in product_ids:
        item = items.get(pid)
        if item is None:
            db.add(PriceListItem(price_list_id=pl.id, product_id=pid, tenant_id=pl.tenant_id, excluded=True))
        else:
            item.excluded = True
    for pid, item in items.items():
        if pid in product_ids or not item.excluded:
            continue
        if item.price is None:
            await db.delete(item)
        else:
            item.excluded = False
    await db.flush()


async def items_of(db: AsyncSession, pl: PriceList) -> dict[int, PriceListItem]:
    rows = await db.scalars(select(PriceListItem).where(PriceListItem.price_list_id == pl.id))
    return {r.product_id: r for r in rows.all()}


def price_source(product: Product, item: PriceListItem | None) -> str:
    """De dónde sale el precio de un producto en una lista: `afuera`, `fijo` (el
    de la lista), `producto` (su precio de venta propio) o `regla` (costo + margen)."""
    if item is not None and item.excluded:
        return "afuera"
    if item is not None and item.price is not None:
        return "fijo"
    return "producto" if product.pricing == PRICING_PRICE else "regla"


def product_price(product: Product, item: PriceListItem | None, pl: PriceList | None, *,
                  cost: Decimal | None = None, price: Decimal | None = None,
                  use_values: bool = False) -> Decimal | None:
    """El precio de un producto en una lista (None si no tiene). Con
    `use_values`, calcula con ese costo y ese precio en vez de los guardados:
    es la vista previa de una actualización. Gemelo de `listPrice` en el frontend."""
    if item is not None and item.price is not None and not item.excluded:
        return item.price
    if not use_values:
        cost, price = product.cost, product.price
    if product.pricing == PRICING_PRICE:
        return price
    if pl is None:
        return compute_price(cost, Decimal(0), 0)
    return compute_price(cost, pl.markup_pct, pl.rounding)


async def prices_for(db: AsyncSession, tenant_id: int, products: list[Product],
                     pl: PriceList | None) -> dict[int, Decimal | None]:
    """El precio de cada producto en la lista. Un producto que la lista deja
    afuera no aparece; uno sin costo ni precio fijo vale None. Sin lista (un
    negocio que nunca abrió Precios), el costo: lo que hace la "General"."""
    items = await items_of(db, pl) if pl is not None else {}
    out: dict[int, Decimal | None] = {}
    for p in products:
        item = items.get(p.id)
        if item is not None and item.excluded:
            continue
        out[p.id] = product_price(p, item, pl)
    return out


async def resolve_list(db: AsyncSession, tenant_id: int, list_id: int | None) -> PriceList | None:
    """La lista elegida, o la predeterminada. Una archivada no se puede elegir."""
    if list_id is None:
        return await get_default(db, tenant_id)
    pl = await assert_owns_list(db, tenant_id, list_id)
    if not pl.is_active:
        raise HTTPException(409, "Esa lista está archivada")
    return pl


async def attach_prices(db: AsyncSession, tenant_id: int, products: list[Product]) -> list[Product]:
    """Pone en `product.sale_price` el precio de la lista predeterminada, el que
    proponen la venta, el bot y el conector. Un producto fuera de esa lista queda sin precio."""
    if not products:
        return products
    prices = await prices_for(db, tenant_id, products, await get_default(db, tenant_id))
    for p in products:
        p.sale_price = prices.get(p.id)
    return products
