from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.access import Actor, get_owner_user
from app.core.database import get_db
from app.schemas.business import (
    CostSuggestionOut, CostSuggestionsApplyIn, PriceUpdateIn, PriceUpdateOut, PriceUpdateRowOut,
)
from app.services.business import price_updates as service

# Actualizar precios es del dueño y los socios: cambia lo que cobra el negocio.
router = APIRouter(prefix="/price-updates", tags=["negocio"])


class UndoOut(BaseModel):
    reverted: int
    kept: int


class AppliedOut(BaseModel):
    count: int


@router.post("/preview", response_model=list[PriceUpdateRowOut])
async def preview_price_update(
    body: PriceUpdateIn,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    return await service.preview(db, actor.user.tenant_id, **body.model_dump())


@router.post("", response_model=PriceUpdateOut)
async def apply_price_update(
    body: PriceUpdateIn,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    update = await service.apply(db, actor.user.tenant_id, actor.user.id, **body.model_dump())
    await db.commit()
    return update


@router.get("/last", response_model=PriceUpdateOut | None)
async def last_price_update(
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    return await service.last_update(db, actor.user.tenant_id)


@router.post("/{update_id}/undo", response_model=UndoOut)
async def undo_price_update(
    update_id: int,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    reverted, kept = await service.undo(db, actor.user.tenant_id, update_id)
    await db.commit()
    return UndoOut(reverted=reverted, kept=kept)


@router.get("/suggestions", response_model=list[CostSuggestionOut])
async def cost_suggestions(
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    """Productos cuya última compra costó distinto que el costo cargado."""
    return await service.suggestions(db, actor.user.tenant_id)


@router.post("/suggestions/apply", response_model=AppliedOut)
async def apply_cost_suggestions(
    body: CostSuggestionsApplyIn,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    count = await service.apply_suggestions(db, actor.user.tenant_id, actor.user.id, body.product_ids)
    await db.commit()
    return AppliedOut(count=count)


@router.post("/suggestions/dismiss", response_model=AppliedOut)
async def dismiss_cost_suggestions(
    body: CostSuggestionsApplyIn,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    await service.dismiss_suggestions(db, actor.user.tenant_id, body.product_ids)
    await db.commit()
    return AppliedOut(count=len(body.product_ids))
