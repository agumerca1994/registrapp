from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.access import Actor, get_owner_user
from app.core.database import get_db
from app.schemas.business import (
    PurchaseItemIn, PurchaseItemOut, PurchaseItemUpdate, PurchaseListIn, PurchaseListOut,
)
from app.services.business import purchases as service

# Las listas de compras las arman el dueño y los socios: pedir es decidir en qué se gasta.
router = APIRouter(prefix="/purchase-lists", tags=["negocio"])


async def _out(db: AsyncSession, tenant_id: int) -> list[PurchaseListOut]:
    items = await service.items_by_list(db, tenant_id)
    return [PurchaseListOut(id=pl.id, name=pl.name,
                            items=[PurchaseItemOut.model_validate(it) for it in items.get(pl.id, [])])
            for pl in await service.list_lists(db, tenant_id)]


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
