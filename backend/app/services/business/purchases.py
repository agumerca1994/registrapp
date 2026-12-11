"""Listas de compras de un negocio.

Una lista es un proveedor o un lugar donde se compra ("Distribuidora Norte",
"Mayorista"), y queda siempre: se llena, se pide por WhatsApp y se vuelve a
llenar. Cada renglón es un producto o algo que no se vende (un insumo), con la
cantidad a pedir.

Cada producto recuerda la última lista donde se lo puso (`purchase_list_id`):
es la que se propone la próxima vez que haga falta reponerlo. Un producto que
está en alguna lista no avisa en Inicio que se está acabando: ya se decidió
reponerlo, y cuándo es cosa de quien compra.

Finalizar la compra (sumar el stock, el costo, el gasto y el proveedor) todavía
no existe.
"""
from __future__ import annotations

from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.business import (
    PURCHASE_OPEN, Product, Purchase, PurchaseLine, PurchaseList, PurchaseListItem,
)
from app.services.business.common import name_and_key
from app.services.business.products import assert_owns_product

MAX_LISTS = 30
MAX_ITEMS = 200


async def list_lists(db: AsyncSession, tenant_id: int) -> list[PurchaseList]:
    return list((await db.scalars(
        select(PurchaseList).where(PurchaseList.tenant_id == tenant_id, PurchaseList.is_active.is_(True))
        .order_by(PurchaseList.name_key)
    )).all())


async def items_by_list(db: AsyncSession, tenant_id: int) -> dict[int, list[PurchaseListItem]]:
    rows = (await db.scalars(
        select(PurchaseListItem).where(PurchaseListItem.tenant_id == tenant_id)
        .order_by(PurchaseListItem.created_at, PurchaseListItem.id)
    )).all()
    out: dict[int, list[PurchaseListItem]] = {}
    for it in rows:
        out.setdefault(it.list_id, []).append(it)
    return out


async def listed_product_ids(db: AsyncSession, tenant_id: int) -> set[int]:
    """Los productos que están en alguna lista activa: ésos ya no avisan."""
    return set((await db.scalars(
        select(PurchaseListItem.product_id).join(PurchaseList, PurchaseList.id == PurchaseListItem.list_id)
        .where(PurchaseListItem.tenant_id == tenant_id, PurchaseListItem.product_id.is_not(None),
               PurchaseList.is_active.is_(True))
    )).all())


async def assert_owns_list(db: AsyncSession, tenant_id: int, list_id: int) -> PurchaseList:
    pl = await db.get(PurchaseList, list_id)
    if pl is None or pl.tenant_id != tenant_id or not pl.is_active:
        raise HTTPException(404, "Lista de compras no encontrada")
    return pl


async def assert_owns_item(db: AsyncSession, tenant_id: int, item_id: int) -> PurchaseListItem:
    item = await db.get(PurchaseListItem, item_id)
    if item is None or item.tenant_id != tenant_id:
        raise HTTPException(404, "No está en la lista")
    return item


async def _assert_name_free(db: AsyncSession, tenant_id: int, key: str, exclude_id: int | None = None) -> None:
    q = select(PurchaseList).where(PurchaseList.tenant_id == tenant_id, PurchaseList.name_key == key)
    if exclude_id is not None:
        q = q.where(PurchaseList.id != exclude_id)
    found = await db.scalar(q)
    if found is not None and found.is_active:
        raise HTTPException(409, "Ya hay una lista con ese nombre")
    if found is not None:
        # Una archivada con el mismo nombre deja lugar.
        await delete_list(db, found)


async def create_list(db: AsyncSession, tenant_id: int, name: str) -> PurchaseList:
    name, key = name_and_key(name)
    await _assert_name_free(db, tenant_id, key)
    if len(await list_lists(db, tenant_id)) >= MAX_LISTS:
        raise HTTPException(409, f"Hasta {MAX_LISTS} listas de compras")
    pl = PurchaseList(tenant_id=tenant_id, name=name, name_key=key)
    db.add(pl)
    await db.flush()
    return pl


async def rename_list(db: AsyncSession, pl: PurchaseList, name: str) -> PurchaseList:
    name, key = name_and_key(name)
    await _assert_name_free(db, pl.tenant_id, key, exclude_id=pl.id)
    pl.name, pl.name_key = name, key
    await db.flush()
    return pl


async def delete_list(db: AsyncSession, pl: PurchaseList) -> None:
    """Borra la lista y sus renglones. Los productos que la tenían como suya se
    quedan sin lista. Explícito y no sólo por CASCADE: SQLite (los tests) no lo aplica."""
    await db.execute(delete(PurchaseListItem).where(PurchaseListItem.list_id == pl.id))
    await db.execute(update(Product).where(Product.purchase_list_id == pl.id).values(purchase_list_id=None))
    # La compra en curso se va con la lista; las terminadas quedan, con el nombre que tenía.
    open_ids = (await db.scalars(select(Purchase.id).where(
        Purchase.list_id == pl.id, Purchase.status == PURCHASE_OPEN))).all()
    if open_ids:
        await db.execute(delete(PurchaseLine).where(PurchaseLine.purchase_id.in_(open_ids)))
        await db.execute(delete(Purchase).where(Purchase.id.in_(open_ids)))
    await db.execute(update(Purchase).where(Purchase.list_id == pl.id).values(list_id=None))
    await db.delete(pl)
    await db.flush()


def _qty(qty: Decimal | None) -> Decimal | None:
    if qty is not None and qty <= 0:
        raise HTTPException(422, "La cantidad tiene que ser mayor a cero")
    return qty


async def add_item(db: AsyncSession, pl: PurchaseList, *, product_id: int | None = None,
                   description: str | None = None, qty: Decimal | None = None,
                   move: bool = False) -> PurchaseListItem:
    """Suma un producto (o algo anotado a mano) a la lista. Si el producto ya
    está en esta lista, cambia la cantidad. Con `move`, lo saca de las otras.
    El producto queda con esta como su lista."""
    qty = _qty(qty)
    count = await db.scalar(select(PurchaseListItem.id).where(PurchaseListItem.list_id == pl.id)
                            .order_by(PurchaseListItem.id.desc()).offset(MAX_ITEMS - 1).limit(1))
    if product_id is None:
        text = " ".join((description or "").split())
        if not text:
            raise HTTPException(422, "Decí qué hay que comprar")
        if count is not None:
            raise HTTPException(409, f"Hasta {MAX_ITEMS} cosas por lista")
        item = PurchaseListItem(tenant_id=pl.tenant_id, list_id=pl.id, description=text[:120], qty=qty)
        db.add(item)
        await db.flush()
        return item

    product = await assert_owns_product(db, pl.tenant_id, product_id)
    item = await db.scalar(select(PurchaseListItem).where(
        PurchaseListItem.list_id == pl.id, PurchaseListItem.product_id == product.id))
    if item is None:
        if count is not None:
            raise HTTPException(409, f"Hasta {MAX_ITEMS} cosas por lista")
        item = PurchaseListItem(tenant_id=pl.tenant_id, list_id=pl.id, product_id=product.id)
        db.add(item)
    item.qty = qty
    if move:
        await db.execute(delete(PurchaseListItem).where(
            PurchaseListItem.product_id == product.id, PurchaseListItem.list_id != pl.id,
            PurchaseListItem.tenant_id == pl.tenant_id))
    product.purchase_list_id = pl.id
    await db.flush()
    return item


async def update_item(db: AsyncSession, item: PurchaseListItem, updates: dict) -> PurchaseListItem:
    """Cambia la cantidad, lo anotado o la lista. Pasarlo a otra lista donde el
    producto ya estaba lo junta con ese renglón."""
    if "qty" in updates:
        item.qty = _qty(updates["qty"])
    if updates.get("description") is not None and item.product_id is None:
        text = " ".join(updates["description"].split())
        if not text:
            raise HTTPException(422, "Decí qué hay que comprar")
        item.description = text[:120]
    target_id = updates.get("list_id")
    if target_id is not None and target_id != item.list_id:
        target = await assert_owns_list(db, item.tenant_id, target_id)
        if item.product_id is not None:
            other = await db.scalar(select(PurchaseListItem).where(
                PurchaseListItem.list_id == target.id, PurchaseListItem.product_id == item.product_id))
            product = await db.get(Product, item.product_id)
            if product is not None:
                product.purchase_list_id = target.id
            if other is not None:
                other.qty = item.qty if item.qty is not None else other.qty
                await db.delete(item)
                await db.flush()
                return other
        item.list_id = target.id
    await db.flush()
    return item


async def remove_item(db: AsyncSession, item: PurchaseListItem) -> None:
    await db.delete(item)
    await db.flush()


async def set_product_list(db: AsyncSession, product: Product, list_id: int | None) -> None:
    """Cambia la lista de un producto desde su ficha. Si estaba en la vieja
    para comprar, se muda a la nueva."""
    old = product.purchase_list_id
    if list_id is not None:
        await assert_owns_list(db, product.tenant_id, list_id)
    product.purchase_list_id = list_id
    if old is None or list_id is None or old == list_id:
        await db.flush()
        return
    item = await db.scalar(select(PurchaseListItem).where(
        PurchaseListItem.list_id == old, PurchaseListItem.product_id == product.id))
    if item is not None:
        await update_item(db, item, {"list_id": list_id})
    await db.flush()
