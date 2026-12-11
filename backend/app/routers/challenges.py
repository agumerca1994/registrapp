"""Primeros pasos: el próximo desafío o rutina de quien pregunta. Ver services/challenges.py."""
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.access import Actor, get_actor, get_owner_user
from app.core.database import get_db
from app.models.business import PRODUCT_KIND_RESALE, Product, SaleLine, Sale
from app.services import challenges as service
from app.services.business import purchases
from app.services.business.common import name_and_key
from app.services.business.sales import lock_tenant
from app.services.challenges import PARAMS

router = APIRouter(prefix="/challenges", tags=["primeros pasos"])


class StepOut(BaseModel):
    key: str
    kind: str
    title: str
    body: str
    cta: str
    href: str | None = None
    action: str | None = None
    copy_text: str | None = None


class Celebrated(BaseModel):
    key: str
    title: str


class NextOut(BaseModel):
    step: StepOut | None = None
    celebrate: list[Celebrated] = []


def _actor(actor: Actor | None) -> Actor:
    if actor is None:
        raise HTTPException(status_code=401, detail="Usuario no registrado")
    return actor


@router.get("/next", response_model=NextOut)
async def next_step(
    skip: list[str] = Query(default=[]),
    actor: Actor | None = Depends(get_actor), db: AsyncSession = Depends(get_db),
):
    """`skip`: lo que este dispositivo no puede hacer (los avisos en un navegador
    sin push): se saltea sin postergarlo, así en otro dispositivo sí aparece."""
    actor = _actor(actor)
    out = await service.next_step(db, actor.user, actor.tenant_kind, skip=set(skip))
    await db.commit()
    return out


@router.post("/{key}/snooze", status_code=204)
async def snooze(key: str, actor: Actor | None = Depends(get_actor), db: AsyncSession = Depends(get_db)):
    actor = _actor(actor)
    await service.snooze(db, actor.user, actor.tenant_kind, key)
    await db.commit()


@router.post("/{key}/dismiss", status_code=204)
async def dismiss(key: str, actor: Actor | None = Depends(get_actor), db: AsyncSession = Depends(get_db)):
    actor = _actor(actor)
    await service.dismiss(db, actor.user, actor.tenant_kind, key)
    await db.commit()


@router.post("/reset", status_code=204)
async def reset(actor: Actor | None = Depends(get_actor), db: AsyncSession = Depends(get_db)):
    """"Reiniciar guía": se olvida lo ofrecido, postergado y descartado de quien pregunta."""
    actor = _actor(actor)
    await service.reset(db, actor.user)
    await db.commit()


class RestockOut(BaseModel):
    list_id: int


RESTOCK_LIST = "Próxima compra"
RESTOCK_ITEMS = 15


@router.post("/compras/start", response_model=RestockOut)
async def start_restock(actor: Actor = Depends(get_owner_user), db: AsyncSession = Depends(get_db)):
    """"¿Vamos de compras?": una lista con lo de reventa que más se vendió en los
    últimos días. Si ya hay una lista con ese nombre, suma ahí."""
    tenant_id = actor.user.tenant_id
    await lock_tenant(db, tenant_id)
    since = service.utcnow() - timedelta(days=PARAMS["restock_days"])
    top = (await db.execute(
        select(SaleLine.product_id, func.sum(SaleLine.qty).label("q"))
        .join(Sale, Sale.id == SaleLine.sale_id)
        .join(Product, Product.id == SaleLine.product_id)
        .where(Sale.tenant_id == tenant_id, Sale.created_at >= since,
               Product.is_active.is_(True), Product.kind == PRODUCT_KIND_RESALE)
        .group_by(SaleLine.product_id).order_by(func.sum(SaleLine.qty).desc()).limit(RESTOCK_ITEMS)
    )).all()
    key = name_and_key(RESTOCK_LIST)[1]
    pl = next((p for p in await purchases.list_lists(db, tenant_id) if p.name_key == key), None)
    if pl is None:
        pl = await purchases.create_list(db, tenant_id, RESTOCK_LIST)
    for product_id, _qty in top:
        await purchases.add_item(db, pl, product_id=product_id)
    await db.commit()
    return RestockOut(list_id=pl.id)
