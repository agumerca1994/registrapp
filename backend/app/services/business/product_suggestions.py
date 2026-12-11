"""Lo vendido anotado a mano que todavía no es un producto.

La app ofrece agregarlo en Inicio y en Ventas: el catálogo nace de las ventas,
sin nada que cargar antes.
"""
import re

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.business import SALE_KIND_TICKET, Product, Sale, SaleLine
from app.services.search import fold_text

# "500 gr de pan" no son 500 unidades de "gr de pan".
_MEASURES = {"g", "gr", "grs", "kg", "kilo", "kilos", "ml", "l", "lt", "lts", "litro", "litros", "cc", "cm", "x"}


def _singular(word: str) -> set[str]:
    return {word, word.removesuffix("s"), word.removesuffix("es")}


def _same_name(a: str, b: str) -> bool:
    """El mismo producto, con o sin plural. Más estricto que `match_by_name` a
    propósito: tener "Pancho" no hace que "Pan" ya exista."""
    first, second = a.split(), b.split()
    return len(first) == len(second) and all(_singular(x) & _singular(y) for x, y in zip(first, second))


async def product_suggestions(db: AsyncSession, tenant_id: int) -> list[tuple[str, int]]:
    """(nombre, id de la última venta que lo tuvo), de lo más nuevo a lo más viejo."""
    known = [p.name_key for p in (await db.scalars(select(Product).where(Product.tenant_id == tenant_id))).all()]
    rows = (await db.execute(
        select(SaleLine.description, SaleLine.qty, Sale.id).join(Sale, Sale.id == SaleLine.sale_id)
        .where(Sale.tenant_id == tenant_id, Sale.kind == SALE_KIND_TICKET, SaleLine.product_id.is_(None))
        .order_by(Sale.created_at.desc(), Sale.id.desc(), SaleLine.position)
        .limit(40)
    )).all()
    found: list[tuple[str, int]] = []
    seen: list[str] = []
    for description, qty, sale_id in rows:
        name = " ".join((description or "").split())
        # "3 empanadas" anotado como una sola cosa: el producto es "empanadas".
        counted = re.match(r"^(\d{1,2}) +(\S.*)$", name)
        if counted and qty == 1 and 1 < int(counted[1]) <= 50 \
                and counted[2].split()[0].lower() not in _MEASURES:
            name = counted[2]
        key = fold_text(name).strip()
        if not key or any(_same_name(key, other) for other in known + seen):
            continue
        seen.append(key)
        found.append((name[0].upper() + name[1:], sale_id))
        if len(found) == 5:
            break
    return found
