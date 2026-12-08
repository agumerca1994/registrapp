"""Los productos que vende un negocio. **Sin commit.**

Un producto no se borra: se archiva (`is_active=false`). Las ventas viejas lo
siguen nombrando (`sale_lines.product_id` es RESTRICT).
"""
from __future__ import annotations

import colorsys
import random
import re
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.business import (
    PRICING_COST, PRICING_PRICE, PRICINGS, PRODUCT_KIND_MADE, PRODUCT_KIND_RESALE, PRODUCT_KINDS, PRODUCT_UNITS,
    Product, ProductPriceChange,
)
from app.services.business.common import match_by_name, name_and_key


# Colores bien distintos entre sí, que se leen sobre el papel crema. Cuando un
# negocio los usó todos, se inventa uno nuevo que tampoco repite.
PRODUCT_COLORS = (
    "#5B4FE9", "#10B981", "#F59E0B", "#EC4899", "#0EA5E9", "#EF4444",
    "#84CC16", "#8B5CF6", "#F97316", "#14B8A6", "#E11D48", "#6366F1",
    "#CA8A04", "#06B6D4", "#D946EF", "#22C55E", "#B45309", "#3B82F6",
    "#A855F7", "#65A30D", "#DB2777", "#0D9488", "#EA580C", "#7C3AED",
)


def pick_color(used: set[str], rng: random.Random | None = None) -> str:
    """Un color al azar que ningún otro producto del negocio tiene."""
    rng = rng or random.Random()
    taken = {c.upper() for c in used if c}
    free = [c for c in PRODUCT_COLORS if c not in taken]
    if free:
        return rng.choice(free)
    return _farthest_color(taken, rng)


def _rgb(color: str) -> tuple[int, int, int]:
    return int(color[1:3], 16), int(color[3:5], 16), int(color[5:7], 16)


def _farthest_color(taken: set[str], rng: random.Random) -> str:
    """De 60 colores al azar, el que más se aleja del más parecido que ya hay:
    con la paleta gastada, al azar solo salían dos rojos casi iguales."""
    used = [_rgb(c) for c in taken if len(c) == 7]
    best, best_gap = "", -1.0
    for _ in range(60):
        r, g, b = colorsys.hls_to_rgb(rng.random(), rng.uniform(0.38, 0.55), rng.uniform(0.55, 0.85))
        rgb = (round(r * 255), round(g * 255), round(b * 255))
        color = "#%02X%02X%02X" % rgb
        if color in taken:
            continue
        gap = min((sum((x - y) ** 2 for x, y in zip(rgb, u)) for u in used), default=1e9)
        if gap > best_gap:
            best, best_gap = color, gap
    return best


async def _used_colors(db: AsyncSession, tenant_id: int) -> set[str]:
    rows = await db.scalars(select(Product.color).where(Product.tenant_id == tenant_id, Product.color.is_not(None)))
    return set(rows.all())


def _check(kind: str | None = None, unit: str | None = None, cost: Decimal | None = None,
           min_stock: Decimal | None = None, pricing: str | None = None, price: Decimal | None = None) -> None:
    if pricing is not None and pricing not in PRICINGS:
        raise HTTPException(status_code=422, detail=f"El precio va por: {', '.join(PRICINGS)}")
    if price is not None and price < 0:
        raise HTTPException(status_code=422, detail="El precio no puede ser negativo")
    if kind is not None and kind not in PRODUCT_KINDS:
        raise HTTPException(status_code=422, detail=f"El tipo tiene que ser uno de: {', '.join(PRODUCT_KINDS)}")
    if unit is not None and unit not in PRODUCT_UNITS:
        raise HTTPException(status_code=422, detail=f"La unidad tiene que ser una de: {', '.join(PRODUCT_UNITS)}")
    if cost is not None and cost < 0:
        raise HTTPException(status_code=422, detail="El costo no puede ser negativo")
    if min_stock is not None and min_stock < 0:
        raise HTTPException(status_code=422, detail="El stock mínimo no puede ser negativo")


_BARCODE_RE = re.compile(r"^[\x21-\x7e]{1,64}$")


def normalize_barcode(raw: str | None) -> str | None:
    """Lo que leyó el escáner o se tipeó, sin espacios. Vacío = sin código.

    Un EAN se lee igual con cualquier lector, pero tipeado puede venir con
    espacios ("779 1234 567890"). Un QR propio puede ser una URL: se acepta
    cualquier carácter visible, hasta 64.
    """
    if raw is None:
        return None
    code = re.sub(r"\s+", "", raw)
    if not code:
        return None
    if not _BARCODE_RE.match(code):
        raise HTTPException(status_code=422, detail="El código tiene que tener hasta 64 letras, números o símbolos")
    return code


async def _assert_barcode_free(db: AsyncSession, tenant_id: int, code: str, exclude_id: int | None = None) -> None:
    q = select(Product).where(Product.tenant_id == tenant_id, Product.barcode == code)
    if exclude_id is not None:
        q = q.where(Product.id != exclude_id)
    other = await db.scalar(q)
    if other is not None:
        archived = "" if other.is_active else " (archivado)"
        raise HTTPException(status_code=409, detail=f"Ese código ya es de «{other.name}»{archived}")


async def assert_owns_product(db: AsyncSession, tenant_id: int, product_id: int) -> Product:
    product = await db.get(Product, product_id)
    if product is None or product.tenant_id != tenant_id:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    return product


async def _assert_name_free(db: AsyncSession, tenant_id: int, key: str, exclude_id: int | None = None) -> None:
    q = select(Product.id).where(Product.tenant_id == tenant_id, Product.name_key == key)
    if exclude_id is not None:
        q = q.where(Product.id != exclude_id)
    if await db.scalar(q) is not None:
        raise HTTPException(status_code=409, detail="Ya hay un producto con ese nombre")


def _pricing_for(kind: str, pricing: str | None, price: Decimal | None) -> str:
    """Lo de reventa va siempre por costo. Sin decir, un elaborado con precio
    va con precio propio."""
    if kind == PRODUCT_KIND_RESALE:
        return PRICING_COST
    if pricing is None:
        return PRICING_PRICE if (kind == PRODUCT_KIND_MADE and price is not None) else PRICING_COST
    return pricing


def record_change(db: AsyncSession, product: Product, field: str, old: Decimal | None, new: Decimal | None,
                  *, source: str = "manual", user_id: int | None = None, update_id: int | None = None,
                  price_list_id: int | None = None) -> None:
    """Una fila del historial de precios, si el valor cambió de verdad."""
    if (old is None and new is None) or (old is not None and new is not None and Decimal(old) == Decimal(new)):
        return
    db.add(ProductPriceChange(
        tenant_id=product.tenant_id, product_id=product.id, field=field, old_value=old, new_value=new,
        source=source, user_id=user_id, update_id=update_id, price_list_id=price_list_id,
    ))


async def list_products(db: AsyncSession, tenant_id: int, *, include_inactive: bool = False) -> list[Product]:
    q = select(Product).where(Product.tenant_id == tenant_id)
    if not include_inactive:
        q = q.where(Product.is_active.is_(True))
    return list((await db.scalars(q.order_by(Product.name_key))).all())


async def create_product(
    db: AsyncSession,
    tenant_id: int,
    *,
    name: str,
    kind: str = "elaborado",
    unit: str = "unidad",
    cost: Decimal | None = None,
    pricing: str | None = None,
    price: Decimal | None = None,
    track_stock: bool | None = None,
    min_stock: Decimal | None = None,
    barcode: str | None = None,
    user_id: int | None = None,
) -> Product:
    name, key = name_and_key(name)
    _check(kind, unit, cost, min_stock, pricing, price)
    await _assert_name_free(db, tenant_id, key)
    barcode = normalize_barcode(barcode)
    if barcode:
        await _assert_barcode_free(db, tenant_id, barcode)
    product = Product(
        tenant_id=tenant_id, name=name, name_key=key, kind=kind, unit=unit,
        cost=cost, pricing=_pricing_for(kind, pricing, price), price=price,
        min_stock=min_stock, barcode=barcode,
        color=pick_color(await _used_colors(db, tenant_id)),
        # Lo de reventa entra con la compra y sale con la venta: lleva stock.
        # Lo elaborado depende de si el negocio quiere contar su producción.
        track_stock=(kind == PRODUCT_KIND_RESALE) if track_stock is None else track_stock,
    )
    db.add(product)
    await db.flush()
    record_change(db, product, "costo", None, product.cost, user_id=user_id)
    record_change(db, product, "precio", None, product.price, user_id=user_id)
    return product


async def update_product(db: AsyncSession, product: Product, tenant_id: int, updates: dict, *,
                         user_id: int | None = None, source: str = "manual") -> Product:
    """Aplica sólo las claves presentes (un `None` explícito en el costo, el
    precio, el stock mínimo o el código los borra). Un costo o un precio que
    cambia queda en el historial."""
    if "name" in updates:
        name, key = name_and_key(updates["name"])
        await _assert_name_free(db, tenant_id, key, exclude_id=product.id)
        product.name, product.name_key = name, key
    _check(updates.get("kind"), updates.get("unit"), updates.get("cost"), updates.get("min_stock"),
           updates.get("pricing"), updates.get("price"))
    old_cost, old_price = product.cost, product.price
    if "barcode" in updates:
        code = normalize_barcode(updates["barcode"])
        if code:
            await _assert_barcode_free(db, tenant_id, code, exclude_id=product.id)
        product.barcode = code
    for field in ("kind", "unit", "cost", "price", "track_stock", "min_stock", "is_active"):
        if field in updates and not (field in ("kind", "unit", "track_stock", "is_active") and updates[field] is None):
            setattr(product, field, updates[field])
    if updates.get("pricing") is not None or "kind" in updates:
        product.pricing = _pricing_for(product.kind, updates.get("pricing") or product.pricing, product.price)
    record_change(db, product, "costo", old_cost, product.cost, source=source, user_id=user_id)
    record_change(db, product, "precio", old_price, product.price, source=source, user_id=user_id)
    await db.flush()
    return product


async def resolve_product(db: AsyncSession, tenant_id: int, term: str) -> list[Product]:
    """De lo que escribe una persona ("coca", "empanada") a los productos
    activos que pueden ser. Vacío o varios = preguntar."""
    return match_by_name(await list_products(db, tenant_id), term)
