"""Un solo WhatsApp a quien creó la cuenta y no cargó nada.

Pedido del usuario (2026-11-30): de los primeros registros casi nadie llegó a
cargar un gasto. El bot le escribe una vez, al día siguiente, con un ejemplo de
cómo arrancar por el chat, que es la forma más corta de cargar algo.

Reglas:
- Sólo a quien tiene el WhatsApp vinculado, no pausó ni eliminó la cuenta y no
  apagó los avisos por WhatsApp (`whatsapp_notifications`).
- "No cargó nada" se mira en el tenant, no en la persona: quien se sumó a un
  hogar donde otro ya carga no necesita que le expliquen cómo arrancar.
- Un empleado de negocio no recibe nada: no eligió la app, lo sumó el dueño.
- Entre 20 horas y 7 días después del alta. Los registros más viejos no lo
  reciben: un mensaje semanas después de crear la cuenta no lo esperaba nadie.
- Se marca `activation_nudged_at` y se commitea ANTES de mandar, así un error o
  un reinicio a mitad de camino nunca lo manda dos veces.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.business import Product, Sale
from app.models.tenant import Tenant
from app.models.user import User, UserRole
from app.services.tenants import tenant_has_data

logger = logging.getLogger(__name__)

MIN_AGE = timedelta(hours=20)
MAX_AGE = timedelta(days=7)
# Un tope por corrida: el número del bot es lo que Evolution arriesga.
MAX_PER_RUN = 40

MSG_HOME = (
    "{hola}, soy tood. Creaste tu cuenta y todavía no anotaste nada, así que te muestro cómo arrancar: "
    "escribime lo último que gastaste como se lo dirías a alguien, por ejemplo *12 lucas verdulería*, "
    "y yo lo anoto.\n\n"
    "Es el único mensaje que te mando por esto."
)
MSG_BUSINESS = (
    "{hola}, soy tood. Creaste la cuenta de tu negocio y todavía no anotaste nada. Para arrancar, "
    "escribime una venta así: *vendí 3 empanadas 4500 efectivo*, y a la noche ves cuánto vendiste.\n\n"
    "Es el único mensaje que te mando por esto."
)


def message_for(first_name: str | None, kind: str) -> str:
    name = (first_name or "").strip()
    hola = f"Hola {name}" if name else "Hola"
    return (MSG_BUSINESS if kind == "business" else MSG_HOME).format(hola=hola)


async def _tenant_is_empty(db: AsyncSession, tenant_id: int) -> bool:
    if await tenant_has_data(db, tenant_id):
        return False
    for model in (Sale, Product):
        if await db.scalar(select(model.id).where(model.tenant_id == tenant_id).limit(1)) is not None:
            return False
    return True


async def candidates(db: AsyncSession, now: datetime | None = None) -> list[tuple[User, str]]:
    """A quién escribirle hoy, con el tipo de cuenta. No escribe nada."""
    now = now or datetime.utcnow()
    rows = (await db.execute(
        select(User, Tenant.kind)
        .join(Tenant, Tenant.id == User.tenant_id)
        .where(
            User.whatsapp_phone.is_not(None),
            User.whatsapp_notifications.is_(True),
            User.activation_nudged_at.is_(None),
            User.paused_at.is_(None),
            User.deleted_at.is_(None),
            User.role != UserRole.employee,
            User.created_at <= now - MIN_AGE,
            User.created_at >= now - MAX_AGE,
        )
        .order_by(User.created_at)
    )).all()
    out: list[tuple[User, str]] = []
    for user, kind in rows:
        if await _tenant_is_empty(db, user.tenant_id):
            out.append((user, kind or "household"))
        if len(out) >= MAX_PER_RUN:
            break
    return out


async def send_due() -> int:
    """El trabajo diario. Devuelve cuántos avisos salieron."""
    from app.core.database import AsyncSessionLocal
    from app.services.whatsapp import send_wa_msg

    async with AsyncSessionLocal() as db:
        due = await candidates(db)
        if not due:
            return 0
        stamp = datetime.utcnow()
        outbox = []
        for user, kind in due:
            user.activation_nudged_at = stamp
            outbox.append((user.whatsapp_phone, message_for(user.first_name, kind)))
        await db.commit()

    sent = 0
    for phone, msg in outbox:
        try:
            if await send_wa_msg(phone, msg) is not None:
                sent += 1
        except Exception:
            logger.exception("activation nudge: no se pudo mandar el aviso")
    logger.info("activation nudge: %s de %s avisos aceptados por Evolution", sent, len(outbox))
    return sent
