"""Los medios de cobro de un negocio. **Sin commit.**

Todo negocio arranca con los 6 de siempre (`DEFAULT_PAYMENT_METHODS`), creados
la primera vez que se piden: no hace falta una migración que los siembre en
cada tenant, y un hogar nunca los tiene. El dueño agrega los suyos y prende o
apaga cualquiera. Uno apagado deja de ofrecerse en la venta y en el cierre,
pero sigue siendo válido: una venta vieja que lo usó se tiene que poder editar,
y el bot o el conector pueden seguir nombrándolo.
"""
from __future__ import annotations

import secrets

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.business import DEFAULT_PAYMENT_METHODS, PaymentMethod
from app.services.business.common import name_and_key

MAX_LABEL = 40
MAX_METHODS = 20
_DEFAULT_KEYS = {key for key, _ in DEFAULT_PAYMENT_METHODS}


def is_custom(method: PaymentMethod) -> bool:
    return method.key not in _DEFAULT_KEYS


async def list_methods(db: AsyncSession, tenant_id: int) -> list[PaymentMethod]:
    """Todos los medios del negocio, activos o no, en el orden en que se
    muestran. Crea los de siempre que falten (idempotente por clave)."""
    rows = list((await db.scalars(
        select(PaymentMethod).where(PaymentMethod.tenant_id == tenant_id)
        .order_by(PaymentMethod.position, PaymentMethod.id)
    )).all())
    have = {m.key for m in rows}
    missing = [(i, key, label) for i, (key, label) in enumerate(DEFAULT_PAYMENT_METHODS) if key not in have]
    if not missing:
        return rows
    # La primera vez llegan varios pedidos juntos (la venta, el día, los medios):
    # el que pierde la carrera no puede dar 500, así que los repetidos se ignoran.
    values = [
        {"tenant_id": tenant_id, "key": key, "label": label, "label_key": name_and_key(label)[1],
         "is_active": True, "position": position}
        for position, key, label in missing
    ]
    dialect = db.get_bind().dialect.name
    insert = pg_insert if dialect == "postgresql" else sqlite_insert
    await db.execute(insert(PaymentMethod).values(values).on_conflict_do_nothing())
    return list((await db.scalars(
        select(PaymentMethod).where(PaymentMethod.tenant_id == tenant_id)
        .order_by(PaymentMethod.position, PaymentMethod.id)
        .execution_options(populate_existing=True)
    )).all())


async def labels(db: AsyncSession, tenant_id: int) -> dict[str, str]:
    """Clave → nombre, de todos los medios del negocio (para avisos y respuestas)."""
    return {m.key: m.label for m in await list_methods(db, tenant_id)}


async def known_keys(db: AsyncSession, tenant_id: int) -> set[str]:
    return {m.key for m in await list_methods(db, tenant_id)}


def label_of(key: str, names: dict[str, str]) -> str:
    """El nombre de un medio; la clave si no está (no debería pasar)."""
    return names.get(key, key)


async def resolve(db: AsyncSession, tenant_id: int, term: str) -> str | None:
    """De lo que escribe una persona o una IA ("efectivo", "Cuenta DNI", "c1a2b3c4")
    a la clave del medio. Por clave exacta o por nombre plegado."""
    methods = await list_methods(db, tenant_id)
    for m in methods:
        if m.key == term:
            return m.key
    try:
        key = name_and_key(term)[1]
    except HTTPException:
        return None
    return next((m.key for m in methods if m.label_key == key), None)


async def _assert_label_free(db: AsyncSession, tenant_id: int, key: str, exclude_id: int | None = None) -> None:
    q = select(PaymentMethod.label).where(PaymentMethod.tenant_id == tenant_id, PaymentMethod.label_key == key)
    if exclude_id is not None:
        q = q.where(PaymentMethod.id != exclude_id)
    other = await db.scalar(q)
    if other is not None:
        raise HTTPException(status_code=409, detail=f"Ya tenés un medio que se llama «{other}»")


def _label(raw: str) -> tuple[str, str]:
    label, key = name_and_key(raw)
    if len(label) > MAX_LABEL:
        raise HTTPException(status_code=422, detail=f"El nombre no puede pasar de {MAX_LABEL} caracteres")
    return label, key


async def create_method(db: AsyncSession, tenant_id: int, label: str) -> PaymentMethod:
    methods = await list_methods(db, tenant_id)
    if len(methods) >= MAX_METHODS:
        raise HTTPException(status_code=422, detail=f"Un negocio puede tener hasta {MAX_METHODS} medios de pago")
    label, label_key = _label(label)
    await _assert_label_free(db, tenant_id, label_key)
    method = PaymentMethod(
        tenant_id=tenant_id, key="c" + secrets.token_hex(4), label=label, label_key=label_key,
        is_active=True, position=max((m.position for m in methods), default=-1) + 1,
    )
    db.add(method)
    await db.flush()
    return method


async def assert_owns_method(db: AsyncSession, tenant_id: int, method_id: int) -> PaymentMethod:
    method = await db.get(PaymentMethod, method_id)
    if method is None or method.tenant_id != tenant_id:
        raise HTTPException(status_code=404, detail="Medio de pago no encontrado")
    return method


async def update_method(db: AsyncSession, method: PaymentMethod, tenant_id: int, updates: dict) -> PaymentMethod:
    """Nombre (sólo los propios: los de siempre son los que entienden el bot y
    los reportes) y si está activo. Siempre queda al menos uno activo: sin
    ninguno no se podría cobrar."""
    if updates.get("label") is not None:
        if not is_custom(method):
            raise HTTPException(status_code=422, detail="Los medios de siempre no se renombran: desactivalo y agregá uno nuevo")
        label, label_key = _label(updates["label"])
        await _assert_label_free(db, tenant_id, label_key, exclude_id=method.id)
        method.label, method.label_key = label, label_key
    if updates.get("is_active") is False and method.is_active:
        others = await db.scalar(
            select(func.count()).select_from(PaymentMethod).where(
                PaymentMethod.tenant_id == tenant_id, PaymentMethod.is_active.is_(True),
                PaymentMethod.id != method.id,
            )
        )
        if not others:
            raise HTTPException(status_code=409, detail="Tiene que quedar al menos un medio de pago activo")
        method.is_active = False
    elif updates.get("is_active") is True:
        method.is_active = True
    await db.flush()
    return method
