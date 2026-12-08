"""Actualizar precios de un negocio, y su historial. **Sin commit.**

Lo que se actualiza es lo que el producto guarda: el costo (lo de reventa, o un
elaborado que va por costo) o su precio de venta propio. Las listas siguen al
costo solas; los precios fijos que el producto tiene en una lista suben con él
(`include_fixed`, prendido por defecto): si no, el producto se seguía vendiendo
al precio viejo y no se veía por qué.

Cada actualización masiva es una `PriceUpdate` con sus cambios en
`product_price_changes`; deshacer la última vuelve cada producto a lo de antes.
Las compras que traen otro costo que el cargado se proponen (`suggestions`),
nunca se aplican solas: una oferta o un error de tipeo movería todas las listas.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal

from fastapi import HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.business import (
    PRICING_PRICE, PRODUCT_KIND_MADE, PRODUCT_KIND_RESALE, STOCK_KIND_PURCHASE, PriceList, PriceListItem,
    PriceUpdate, Product, ProductPriceChange, StockMovement,
)
from app.services.business import price_lists
from app.services.business.products import list_products, record_change

CENT = Decimal("0.01")
SCOPES = ("todos", "reventa", "elaborado", "seleccion")
# Las compras de hace más de esto no proponen un costo: ya pasó otra cosa.
SUGGESTION_DAYS = 120


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def target_field(product: Product) -> str:
    """Qué número del producto se actualiza: su precio propio, o su costo."""
    return "precio" if product.pricing == PRICING_PRICE else "costo"


def _current(product: Product) -> Decimal | None:
    return product.price if target_field(product) == "precio" else product.cost


def _check(scope: str, mode: str, value: Decimal, rounding: int, ids: list[int] | None) -> None:
    if scope not in SCOPES:
        raise HTTPException(422, "No sé a qué productos aplicarlo")
    if mode not in ("pct", "monto"):
        raise HTTPException(422, "El ajuste es por % o por monto")
    if value == 0:
        raise HTTPException(422, "El ajuste no puede ser cero")
    if mode == "pct" and not (Decimal(-100) < value <= Decimal(1000)):
        raise HTTPException(422, "El porcentaje tiene que ser mayor a -100% y hasta 1.000%")
    if rounding not in price_lists.ROUNDINGS:
        raise HTTPException(422, "Ese redondeo no existe")
    if scope == "seleccion" and not ids:
        raise HTTPException(422, "Elegí al menos un producto")


def _new_value(old: Decimal, field: str, mode: str, value: Decimal, rounding: int) -> Decimal:
    raw = old * (1 + value / 100) if mode == "pct" else old + value
    if field == "precio" and rounding and raw > 0:
        # El mismo redondeo que una lista: hacia arriba, al múltiplo.
        return price_lists.compute_price(raw, Decimal(0), rounding)
    return Decimal(raw).quantize(CENT, rounding=ROUND_HALF_UP)


async def _products(db: AsyncSession, tenant_id: int, scope: str, ids: list[int] | None) -> list[Product]:
    products = await list_products(db, tenant_id)
    if scope == "reventa":
        products = [p for p in products if p.kind == PRODUCT_KIND_RESALE]
    elif scope == "elaborado":
        products = [p for p in products if p.kind == PRODUCT_KIND_MADE]
    if ids is not None:
        wanted = set(ids)
        products = [p for p in products if p.id in wanted]
    return products


async def _fixed_prices(db: AsyncSession, tenant_id: int) -> dict[int, list[tuple[PriceList, PriceListItem]]]:
    """Los precios fijos de cada producto en las listas activas, la predeterminada primero."""
    rows = (await db.execute(
        select(PriceList, PriceListItem)
        .join(PriceListItem, PriceListItem.price_list_id == PriceList.id)
        .where(PriceList.tenant_id == tenant_id, PriceList.is_active.is_(True),
               PriceListItem.price.is_not(None), PriceListItem.excluded.is_(False))
        .order_by(PriceList.is_default.desc(), PriceList.name_key)
    )).all()
    out: dict[int, list[tuple[PriceList, PriceListItem]]] = {}
    for pl, item in rows:
        out.setdefault(item.product_id, []).append((pl, item))
    return out


async def preview(db: AsyncSession, tenant_id: int, *, scope: str, mode: str, value: Decimal,
                  rounding: int = 0, product_ids: list[int] | None = None,
                  include_fixed: bool = True) -> list[dict]:
    """Cada producto con su antes y su después, sus precios fijos en las listas
    y cómo queda en la lista predeterminada. Lo que no se puede actualizar viene con `skip`."""
    value = Decimal(value)
    _check(scope, mode, value, rounding, product_ids)
    products = await _products(db, tenant_id, scope, product_ids if scope == "seleccion" else None)
    default = await price_lists.get_default(db, tenant_id)
    items = await price_lists.items_of(db, default) if default is not None else {}
    fixed_by_product = await _fixed_prices(db, tenant_id)
    rows = []
    for p in products:
        field, old = target_field(p), _current(p)
        item = items.get(p.id)
        fixed = [{"list_id": pl.id, "list_name": pl.name, "old": it.price, "new": None}
                 for pl, it in fixed_by_product.get(p.id, [])]
        row = {"product_id": p.id, "name": p.name, "field": field, "old": old, "new": None,
               "sale_old": None if item and item.excluded else price_lists.product_price(p, item, default),
               "sale_new": None, "skip": None,
               "sale_fixed": price_lists.price_source(p, item) == "fijo", "fixed": fixed}
        if old is None:
            row["skip"] = "sin precio" if field == "precio" else "sin costo"
        else:
            new = _new_value(Decimal(old), field, mode, value, rounding)
            if new < 0:
                row["skip"] = "quedaría negativo"
            else:
                row["new"] = new
                if include_fixed:
                    for f in fixed:
                        # Un precio fijo es de venta: lleva el redondeo.
                        f["new"] = max(_new_value(Decimal(f["old"]), "precio", mode, value, rounding), Decimal(0))
                if not (item and item.excluded):
                    cost, price = (p.cost, new) if field == "precio" else (new, p.price)
                    sale = price_lists.product_price(p, item, default, cost=cost, price=price, use_values=True)
                    if include_fixed and row["sale_fixed"]:
                        sale = next(f["new"] for f in fixed if default is not None and f["list_id"] == default.id)
                    row["sale_new"] = sale
        rows.append(row)
    return rows


async def apply(db: AsyncSession, tenant_id: int, user_id: int | None, *, scope: str, mode: str,
                value: Decimal, rounding: int = 0, product_ids: list[int] | None = None,
                include_fixed: bool = True) -> PriceUpdate:
    """Aplica la actualización. Con `product_ids`, sólo a esos (los que quedaron
    tildados en la vista previa), aunque el alcance sea "todos"."""
    rows = await preview(db, tenant_id, scope=scope, mode=mode, value=value, rounding=rounding,
                         product_ids=product_ids, include_fixed=include_fixed)
    if product_ids is not None:
        wanted = set(product_ids)
        rows = [r for r in rows if r["product_id"] in wanted]
    rows = [r for r in rows if r["skip"] is None and r["new"] != r["old"]]
    if not rows:
        raise HTTPException(422, "No hay ningún producto para actualizar")
    update = PriceUpdate(tenant_id=tenant_id, user_id=user_id, scope=scope, mode=mode, value=Decimal(value),
                         count=len(rows))
    db.add(update)
    await db.flush()
    by_id = {p.id: p for p in await list_products(db, tenant_id)}
    for r in rows:
        p = by_id[r["product_id"]]
        if r["field"] == "precio":
            p.price = r["new"]
        else:
            p.cost = r["new"]
        record_change(db, p, r["field"], r["old"], r["new"], source="masivo", user_id=user_id, update_id=update.id)
        for f in r["fixed"]:
            if f["new"] is None:
                continue
            it = await db.get(PriceListItem, (f["list_id"], p.id))
            it.price = f["new"]
            record_change(db, p, "lista", f["old"], f["new"], source="masivo", user_id=user_id,
                          update_id=update.id, price_list_id=f["list_id"])
    await db.flush()
    return update


async def last_update(db: AsyncSession, tenant_id: int) -> PriceUpdate | None:
    """La última actualización, si todavía se puede deshacer."""
    last = await db.scalar(select(PriceUpdate).where(PriceUpdate.tenant_id == tenant_id)
                           .order_by(PriceUpdate.id.desc()).limit(1))
    return last if last is not None and last.undone_at is None else None


async def undo(db: AsyncSession, tenant_id: int, update_id: int) -> tuple[int, int]:
    """Vuelve cada producto a lo de antes. Un producto que se cambió después
    queda como está: deshacer no pisa lo que se hizo más tarde.
    Devuelve (vueltos, que quedaron como estaban)."""
    last = await last_update(db, tenant_id)
    if last is None or last.id != update_id:
        raise HTTPException(409, "Sólo se puede deshacer la última actualización")
    changes = list((await db.scalars(select(ProductPriceChange)
                                     .where(ProductPriceChange.update_id == update_id))).all())
    reverted = kept = 0
    for c in changes:
        if c.field == "lista":
            it = await db.get(PriceListItem, (c.price_list_id, c.product_id))
            if it is not None and it.price is not None and c.new_value is not None \
                    and Decimal(it.price) == Decimal(c.new_value):
                it.price = c.old_value
            continue  # cuenta el producto, no cada lista
        p = await db.get(Product, c.product_id)
        current = None if p is None else (p.price if c.field == "precio" else p.cost)
        if p is None or current is None or c.new_value is None or Decimal(current) != Decimal(c.new_value):
            kept += 1
            continue
        if c.field == "precio":
            p.price = c.old_value
        else:
            p.cost = c.old_value
        reverted += 1
    await db.execute(delete(ProductPriceChange).where(ProductPriceChange.update_id == update_id,
                                                      ProductPriceChange.tenant_id == tenant_id))
    last.undone_at = _now()
    await db.flush()
    return reverted, kept


async def history(db: AsyncSession, tenant_id: int, product: Product, limit: int = 30) -> list[ProductPriceChange]:
    """Los cambios de costo y precio, y de sus precios fijos (con `list_name`)."""
    rows = (await db.execute(
        select(ProductPriceChange, PriceList.name)
        .outerjoin(PriceList, PriceList.id == ProductPriceChange.price_list_id)
        .where(ProductPriceChange.tenant_id == tenant_id, ProductPriceChange.product_id == product.id)
        .order_by(ProductPriceChange.created_at.desc(), ProductPriceChange.id.desc()).limit(limit)
    )).all()
    out = []
    for change, list_name in rows:
        change.list_name = list_name
        out.append(change)
    return out


async def suggestions(db: AsyncSession, tenant_id: int, product_ids: list[int] | None = None) -> list[dict]:
    """Los productos cuya última compra costó distinto que el costo cargado,
    comprada después del último cambio de costo y de "Dejar así"."""
    products = [p for p in await list_products(db, tenant_id) if p.pricing != PRICING_PRICE]
    if product_ids is not None:
        wanted = set(product_ids)
        products = [p for p in products if p.id in wanted]
    if not products:
        return []
    ids = [p.id for p in products]
    since = (_now() - timedelta(days=SUGGESTION_DAYS)).date()
    purchases = (await db.scalars(
        select(StockMovement)
        .where(StockMovement.tenant_id == tenant_id, StockMovement.product_id.in_(ids),
               StockMovement.kind == STOCK_KIND_PURCHASE, StockMovement.unit_cost.is_not(None),
               StockMovement.movement_date >= since)
        .order_by(StockMovement.movement_date.desc(), StockMovement.id.desc())
    )).all()
    latest: dict[int, StockMovement] = {}
    for m in purchases:
        latest.setdefault(m.product_id, m)
    changed = dict((await db.execute(
        select(ProductPriceChange.product_id, func.max(ProductPriceChange.created_at))
        .where(ProductPriceChange.tenant_id == tenant_id, ProductPriceChange.field == "costo",
               ProductPriceChange.product_id.in_(ids))
        .group_by(ProductPriceChange.product_id)
    )).all())
    out = []
    for p in products:
        m = latest.get(p.id)
        if m is None or (p.cost is not None and Decimal(m.unit_cost) == Decimal(p.cost)):
            continue
        seen = max([t for t in (p.cost_reviewed_at, changed.get(p.id)) if t is not None], default=None)
        if seen is not None and m.created_at is not None and m.created_at <= seen:
            continue
        out.append({"product_id": p.id, "name": p.name, "cost": p.cost, "purchase_cost": m.unit_cost,
                    "purchase_date": m.movement_date})
    return out


async def apply_suggestions(db: AsyncSession, tenant_id: int, user_id: int | None, product_ids: list[int]) -> int:
    """Pone como costo lo que costó la última compra de cada uno."""
    rows = await suggestions(db, tenant_id, product_ids)
    for r in rows:
        p = await db.get(Product, r["product_id"])
        old = p.cost
        p.cost = r["purchase_cost"]
        record_change(db, p, "costo", old, p.cost, source="compra", user_id=user_id)
    await db.flush()
    return len(rows)


async def dismiss_suggestions(db: AsyncSession, tenant_id: int, product_ids: list[int]) -> None:
    """"Dejar así": esta compra deja de proponer su costo. La próxima, sí."""
    now = _now()
    for p in await list_products(db, tenant_id):
        if p.id in set(product_ids):
            p.cost_reviewed_at = now
    await db.flush()
