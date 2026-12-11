from fastapi import APIRouter, Depends, Response, status
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.business import Product, Purchase

from app.core.access import Actor, get_owner_user
from app.core.database import get_db
from app.schemas.business import (
    PurchaseDraftIn, PurchaseFinishIn, PurchaseFinishOut, PurchaseItemIn, PurchaseItemOut,
    PurchaseItemUpdate, PurchaseLineOut, PurchaseListIn, PurchaseListOut, PurchaseOut,
)
from app.services.business import purchases as service
from app.services.business import purchasing

# Las listas de compras las arman el dueño y los socios: pedir es decidir en qué se gasta.
router = APIRouter(prefix="/purchase-lists", tags=["negocio"])


async def _out(db: AsyncSession, tenant_id: int) -> list[PurchaseListOut]:
    items = await service.items_by_list(db, tenant_id)
    open_ids = await purchasing.open_by_list(db, tenant_id)
    return [PurchaseListOut(id=pl.id, name=pl.name, open_purchase_id=open_ids.get(pl.id),
                            items=[PurchaseItemOut.model_validate(it) for it in items.get(pl.id, [])])
            for pl in await service.list_lists(db, tenant_id)]


async def _purchase_out(db: AsyncSession, p) -> PurchaseOut:
    lines = await purchasing.lines_of(db, p.id)
    ids = {l.product_id for l in lines if l.product_id}
    products = {pr.id: pr for pr in (await db.scalars(select(Product).where(Product.id.in_(ids)))).all()} if ids else {}

    def line_out(l) -> PurchaseLineOut:
        out = PurchaseLineOut.model_validate(l)
        pr = products.get(l.product_id)
        out.name = pr.name if pr else l.description
        out.unit = pr.unit if pr else ("unidad" if l.kind == "item" else None)
        return out

    return PurchaseOut(id=p.id, list_id=p.list_id, list_name=p.list_name, status=p.status,
                       purchase_date=p.purchase_date, expense_entry_id=p.expense_entry_id,
                       lines=[line_out(l) for l in lines], total=purchasing.total(lines),
                       invoice_type=p.invoice_type, invoice_number=p.invoice_number,
                       invoice_label=purchasing.invoice_label(p.invoice_type, p.invoice_number))


@router.get("", response_model=list[PurchaseListOut])
async def list_purchase_lists(actor: Actor = Depends(get_owner_user), db: AsyncSession = Depends(get_db)):
    """Todas las listas con sus renglones: son pocas y cortas."""
    return await _out(db, actor.user.tenant_id)


@router.post("", response_model=PurchaseListOut, status_code=status.HTTP_201_CREATED)
async def create_purchase_list(body: PurchaseListIn, actor: Actor = Depends(get_owner_user),
                               db: AsyncSession = Depends(get_db)):
    pl = await service.create_list(db, actor.user.tenant_id, body.name)
    await db.commit()
    return PurchaseListOut(id=pl.id, name=pl.name, items=[])


@router.patch("/{list_id}", response_model=list[PurchaseListOut])
async def rename_purchase_list(list_id: int, body: PurchaseListIn, actor: Actor = Depends(get_owner_user),
                               db: AsyncSession = Depends(get_db)):
    pl = await service.assert_owns_list(db, actor.user.tenant_id, list_id)
    await service.rename_list(db, pl, body.name)
    out = await _out(db, actor.user.tenant_id)
    await db.commit()
    return out


@router.delete("/{list_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_purchase_list(list_id: int, actor: Actor = Depends(get_owner_user),
                               db: AsyncSession = Depends(get_db)):
    pl = await service.assert_owns_list(db, actor.user.tenant_id, list_id)
    await service.delete_list(db, pl)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{list_id}/items", response_model=list[PurchaseListOut], status_code=status.HTTP_201_CREATED)
async def add_purchase_item(list_id: int, body: PurchaseItemIn, actor: Actor = Depends(get_owner_user),
                            db: AsyncSession = Depends(get_db)):
    pl = await service.assert_owns_list(db, actor.user.tenant_id, list_id)
    await service.add_item(db, pl, **body.model_dump())
    out = await _out(db, actor.user.tenant_id)
    await db.commit()
    return out


@router.patch("/items/{item_id}", response_model=list[PurchaseListOut])
async def update_purchase_item(item_id: int, body: PurchaseItemUpdate, actor: Actor = Depends(get_owner_user),
                               db: AsyncSession = Depends(get_db)):
    item = await service.assert_owns_item(db, actor.user.tenant_id, item_id)
    await service.update_item(db, item, body.model_dump(exclude_unset=True))
    out = await _out(db, actor.user.tenant_id)
    await db.commit()
    return out


@router.delete("/items/{item_id}", response_model=list[PurchaseListOut])
async def remove_purchase_item(item_id: int, actor: Actor = Depends(get_owner_user),
                               db: AsyncSession = Depends(get_db)):
    item = await service.assert_owns_item(db, actor.user.tenant_id, item_id)
    await service.remove_item(db, item)
    out = await _out(db, actor.user.tenant_id)
    await db.commit()
    return out


# ── La compra en curso ─────────────────────────────────────────────────────────
purchases_router = APIRouter(prefix="/purchases", tags=["negocio"])


@router.post("/{list_id}/purchase", response_model=PurchaseOut)
async def start_purchase(list_id: int, actor: Actor = Depends(get_owner_user), db: AsyncSession = Depends(get_db)):
    """Empieza a comprar con esta lista, o devuelve la compra que ya estaba en curso."""
    pl = await service.assert_owns_list(db, actor.user.tenant_id, list_id)
    p = await purchasing.start(db, pl, actor.user.id)
    out = await _purchase_out(db, p)
    await db.commit()
    return out


@purchases_router.get("/by-expense/{entry_id}", response_model=PurchaseOut)
async def purchase_of_expense(entry_id: int, actor: Actor = Depends(get_owner_user), db: AsyncSession = Depends(get_db)):
    """La compra que generó un egreso: lo que se compró y el comprobante, para su ficha."""
    p = await db.scalar(select(Purchase).where(
        Purchase.tenant_id == actor.user.tenant_id, Purchase.expense_entry_id == entry_id))
    if p is None:
        raise HTTPException(404, "Ese egreso no viene de una compra")
    return await _purchase_out(db, p)


@purchases_router.get("/{purchase_id}", response_model=PurchaseOut)
async def get_purchase(purchase_id: int, actor: Actor = Depends(get_owner_user), db: AsyncSession = Depends(get_db)):
    p = await purchasing.assert_owns_purchase(db, actor.user.tenant_id, purchase_id)
    return await _purchase_out(db, p)


@purchases_router.put("/{purchase_id}", response_model=PurchaseOut)
async def save_purchase(purchase_id: int, body: PurchaseDraftIn, actor: Actor = Depends(get_owner_user),
                        db: AsyncSession = Depends(get_db)):
    """Lo que está en pantalla, entero: se llama a cada cambio para poder dejarla y retomarla."""
    p = await purchasing.assert_owns_purchase(db, actor.user.tenant_id, purchase_id)
    await purchasing.save_draft(db, p, purchase_date=body.purchase_date,
                                lines=[purchasing.LineIn(**l.model_dump()) for l in body.lines])
    out = await _purchase_out(db, p)
    await db.commit()
    return out


@purchases_router.delete("/{purchase_id}", status_code=status.HTTP_204_NO_CONTENT)
async def discard_purchase(purchase_id: int, actor: Actor = Depends(get_owner_user),
                           db: AsyncSession = Depends(get_db)):
    p = await purchasing.assert_owns_purchase(db, actor.user.tenant_id, purchase_id)
    await purchasing.discard(db, p)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@purchases_router.post("/{purchase_id}/finish", response_model=PurchaseFinishOut)
async def finish_purchase(purchase_id: int, body: PurchaseFinishIn, actor: Actor = Depends(get_owner_user),
                          db: AsyncSession = Depends(get_db)):
    """Sube el stock, actualiza los costos y la carga como egreso, todo junto."""
    p = await purchasing.assert_owns_purchase(db, actor.user.tenant_id, purchase_id)
    done = await purchasing.finish(db, p, user_id=actor.user.id, **body.model_dump())
    await db.commit()
    return PurchaseFinishOut(expense_entry_id=done.expense_entry_id, total=done.total,
                             updated_costs=done.updated_costs, created_products=done.created_products)
