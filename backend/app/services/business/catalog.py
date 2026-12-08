"""El catálogo de una lista de precios. **Sin commit.**

Cada lista se puede compartir como catálogo: un link público con los productos
de la lista, su foto y su precio en esa lista. Nada que armar aparte: lo que
cambia en la lista cambia en el catálogo. Quien lo abre arma un pedido que sale
por WhatsApp al número del negocio; el pedido no entra solo como venta.

El link es la única llave (`catalog_token`, aleatorio): cambiarlo mata el viejo,
y apagarlo lo saca de internet. Lo que se publica es sólo lo que se vende:
nombre, foto, unidad y precio. Nunca el costo ni el stock: un stock mal cargado
no puede esconder un producto (la misma regla que la venta, que no se frena).
"""
from __future__ import annotations

import re
import secrets
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.business import PriceList, Product, ProductPhoto
from app.models.tenant import TENANT_KIND_BUSINESS, Tenant
from app.services.business import price_lists
from app.services.business.products import list_products
from app.services.participants import normalize_phone


def new_token() -> str:
    return secrets.token_urlsafe(12)


def clean_phone(raw: str | None) -> str | None:
    """El WhatsApp de los pedidos, como +dígitos. Vacío = sin número."""
    if raw is None or not raw.strip():
        return None
    phone = normalize_phone(raw)
    if not re.fullmatch(r"\+\d{8,15}", phone):
        raise HTTPException(422, "Ese número de WhatsApp no parece válido")
    return phone


async def share(db: AsyncSession, pl: PriceList, *, phone: str | None, default_phone: str | None,
                regenerate: bool = False) -> PriceList:
    """Prende el catálogo (o le cambia el link). El teléfono que no se diga es
    el que ya tenía, o el WhatsApp vinculado de quien lo prende."""
    if not pl.is_active:
        raise HTTPException(409, "Una lista archivada no se comparte")
    if pl.catalog_token is None or regenerate:
        pl.catalog_token = new_token()
    if phone is not None:
        pl.catalog_phone = clean_phone(phone)
    elif pl.catalog_phone is None and default_phone:
        pl.catalog_phone = clean_phone(default_phone)
    await db.flush()
    return pl


async def unshare(db: AsyncSession, pl: PriceList) -> PriceList:
    pl.catalog_token = None
    await db.flush()
    return pl


async def _by_token(db: AsyncSession, token: str) -> tuple[PriceList, Tenant]:
    row = (await db.execute(
        select(PriceList, Tenant).join(Tenant, Tenant.id == PriceList.tenant_id)
        .where(PriceList.catalog_token == token)
    )).first() if token else None
    # Un link apagado, cambiado o de una lista archivada: el mismo 404, sin pistas.
    if row is None or not row[0].is_active or row[1].kind != TENANT_KIND_BUSINESS:
        raise HTTPException(404, "Este catálogo ya no está disponible")
    return row[0], row[1]


async def _offered(db: AsyncSession, pl: PriceList) -> tuple[list[Product], dict[int, Decimal | None]]:
    products = await list_products(db, pl.tenant_id)
    prices = await price_lists.prices_for(db, pl.tenant_id, products, pl)
    # Sin precio no se puede pedir: no se muestra.
    offered = [p for p in products if prices.get(p.id) is not None]
    return offered, prices


async def public_catalog(db: AsyncSession, token: str) -> dict:
    pl, tenant = await _by_token(db, token)
    products, prices = await _offered(db, pl)
    return {
        # El nombre de la lista no: "Amigos" o "Mayorista" es del negocio, no del cliente.
        "business": tenant.name,
        "phone": pl.catalog_phone,
        "products": [
            {"id": p.id, "name": p.name, "unit": p.unit, "price": prices[p.id], "color": p.color,
             "photo_rev": p.photo_rev}
            for p in products
        ],
    }


async def public_photo(db: AsyncSession, token: str, product_id: int) -> ProductPhoto:
    pl, _ = await _by_token(db, token)
    products, _ = await _offered(db, pl)
    if product_id not in {p.id for p in products}:
        raise HTTPException(404, "Esa foto no está en el catálogo")
    photo = await db.scalar(select(ProductPhoto).where(
        ProductPhoto.product_id == product_id, ProductPhoto.tenant_id == pl.tenant_id))
    if photo is None:
        raise HTTPException(404, "Ese producto no tiene foto")
    return photo
