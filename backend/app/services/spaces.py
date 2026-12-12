"""Los espacios (hogares o negocios) de una persona con un mismo login.

Cada espacio es una fila de `users` con el mismo `firebase_uid` (core/spaces.py
explica por qué). Hasta `MAX_SPACES` por correo, contando los que se crean y
los que se suman con un código (decisión del usuario, 2026-12-12).

Un espacio nuevo copia de la fila actual lo que es de la persona: nombre, mail,
el WhatsApp ya verificado (es el mismo teléfono, la misma persona) y si acepta
avisos por WhatsApp. El alias no: es único y queda en el primer espacio.
"""
from __future__ import annotations

from dataclasses import dataclass

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.spaces import ALL_SPACES, MAX_SPACES
from app.models.tenant import TENANT_KIND_BUSINESS, TENANT_KINDS, Tenant
from app.models.user import User, UserRole


@dataclass
class SpaceOut:
    tenant_id: int
    name: str
    kind: str
    role: str
    default: bool


async def list_spaces(db: AsyncSession, firebase_uid: str) -> list[SpaceOut]:
    rows = await db.execute(
        select(User.tenant_id, Tenant.name, Tenant.kind, User.role, User.space_default)
        .join(Tenant, Tenant.id == User.tenant_id)
        .where(User.firebase_uid == firebase_uid, User.deleted_at.is_(None))
        .order_by(User.id)
        .execution_options(**{ALL_SPACES: True})
    )
    return [SpaceOut(tid, name, kind, getattr(role, "value", role), bool(default))
            for tid, name, kind, role, default in rows.all()]


async def _count(db: AsyncSession, firebase_uid: str) -> int:
    return await db.scalar(
        select(func.count()).select_from(User)
        .where(User.firebase_uid == firebase_uid, User.deleted_at.is_(None))
        .execution_options(**{ALL_SPACES: True})
    ) or 0


async def _assert_room(db: AsyncSession, firebase_uid: str) -> None:
    if await _count(db, firebase_uid) >= MAX_SPACES:
        raise HTTPException(status_code=409, detail=f"Podés tener hasta {MAX_SPACES} espacios con este correo.")


def _copy_person(me: User, tenant_id: int, role: UserRole) -> User:
    return User(
        firebase_uid=me.firebase_uid, tenant_id=tenant_id, email=me.email,
        first_name=me.first_name, last_name=me.last_name, display_name=me.display_name,
        phone_number=me.phone_number, role=role, space_default=False,
        whatsapp_phone=me.whatsapp_phone, whatsapp_notifications=me.whatsapp_notifications,
        whatsapp_gate_pending=False, discoverable=me.discoverable,
    )


async def create_space(db: AsyncSession, me: User, *, kind: str, name: str) -> User:
    """Un hogar o un negocio nuevo, con quien lo crea como dueño. Sólo flush."""
    from app.routers.auth import _generate_tenant_code
    from app.services import tenants as tenants_service

    if kind not in TENANT_KINDS:
        raise HTTPException(status_code=422, detail="Tipo de espacio desconocido")
    if kind == TENANT_KIND_BUSINESS and not settings.BUSINESS_SIGNUP_ENABLED:
        raise HTTPException(status_code=403, detail="El alta de negocios todavía no está abierta")
    name = (name or "").strip()
    if not name:
        raise HTTPException(status_code=422, detail="Ponele un nombre")
    await _assert_room(db, me.firebase_uid)
    tenant = Tenant(name=name[:100], code=_generate_tenant_code(), kind=kind)
    db.add(tenant)
    await db.flush()
    if kind == TENANT_KIND_BUSINESS:
        await tenants_service.seed_business_categories(db, tenant.id)
    row = _copy_person(me, tenant.id, UserRole.admin)
    db.add(row)
    await db.flush()
    return row


async def join_space(db: AsyncSession, me: User, *, code: str) -> User:
    """Sumarse a un hogar o negocio con su código, como un espacio más. Sólo flush."""
    tenant = await db.scalar(select(Tenant).where(Tenant.code == (code or "").strip().upper()))
    if tenant is None:
        raise HTTPException(status_code=404, detail="No hay ningún hogar ni negocio con ese código.")
    mine = await db.scalar(
        select(User.id).where(User.firebase_uid == me.firebase_uid, User.tenant_id == tenant.id)
        .execution_options(**{ALL_SPACES: True}))
    if mine is not None:
        raise HTTPException(status_code=409, detail="Ya estás en ese espacio.")
    await _assert_room(db, me.firebase_uid)
    # A un negocio se entra como empleado, igual que en el alta (routers/auth.py join).
    role = UserRole.employee if tenant.kind == TENANT_KIND_BUSINESS else UserRole.member
    row = _copy_person(me, tenant.id, role)
    db.add(row)
    await db.flush()
    return row
