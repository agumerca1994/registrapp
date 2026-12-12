"""Los espacios de quien pide: listar, crear uno y sumarse a otro con su código
(services/spaces.py). Cualquiera los usa, empleados incluidos: un empleado de un
negocio puede tener su propio hogar."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.firebase import get_current_user
from app.models.user import User
from app.services import spaces as spaces_service

router = APIRouter(prefix="/spaces", tags=["spaces"])


class SpaceOut(BaseModel):
    tenant_id: int
    name: str
    kind: str
    role: str
    default: bool


class SpaceCreate(BaseModel):
    kind: Literal["household", "business"]
    name: str = Field(min_length=1, max_length=100)


class SpaceJoin(BaseModel):
    code: str = Field(min_length=4, max_length=20)


async def _me(firebase_user: dict, db: AsyncSession) -> User:
    me = await db.scalar(select(User).where(User.firebase_uid == firebase_user["uid"]))
    if me is None:
        raise HTTPException(status_code=401, detail="Usuario no registrado")
    return me


@router.get("", response_model=list[SpaceOut])
async def list_my_spaces(firebase_user: dict = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    await _me(firebase_user, db)
    return [SpaceOut(**s.__dict__) for s in await spaces_service.list_spaces(db, firebase_user["uid"])]


@router.post("", response_model=SpaceOut, status_code=201)
async def create_space(body: SpaceCreate, firebase_user: dict = Depends(get_current_user),
                       db: AsyncSession = Depends(get_db)):
    me = await _me(firebase_user, db)
    row = await spaces_service.create_space(db, me, kind=body.kind, name=body.name)
    await db.commit()
    return SpaceOut(tenant_id=row.tenant_id, name=body.name.strip(), kind=body.kind, role="admin", default=False)


@router.post("/join", response_model=SpaceOut, status_code=201)
async def join_space(body: SpaceJoin, firebase_user: dict = Depends(get_current_user),
                     db: AsyncSession = Depends(get_db)):
    me = await _me(firebase_user, db)
    row = await spaces_service.join_space(db, me, code=body.code)
    await db.commit()
    spaces = await spaces_service.list_spaces(db, firebase_user["uid"])
    s = next(s for s in spaces if s.tenant_id == row.tenant_id)
    return SpaceOut(**s.__dict__)
