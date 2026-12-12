"""Envío de notificaciones push por Firebase Cloud Messaging.

No agrega ningún proveedor nuevo: `firebase_admin` ya estaba en el proyecto
para verificar los tokens de Auth, y la misma credencial sirve para mandar.

Dos reglas que cumple todo lo de acá:

- **Un fallo mandando nunca tumba el request que lo originó.** Compartir un
  gasto tiene que funcionar aunque FCM esté caído, igual que ya pasa con
  WhatsApp: se loguea y se sigue. Un push que no sale es un aviso perdido; un
  500 al compartir es el gasto perdido.
- **Los tokens muertos se borran solos.** FCM rota tokens y deja de entregar
  sin avisar; si nadie los limpia, la tabla se llena de destinos inválidos y
  cada envío arrastra el error. Cuando FCM responde que un token no existe más,
  esa fila se va.
"""

from __future__ import annotations

import asyncio
import logging

from firebase_admin import messaging
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.device_token import DeviceToken
from app.models.tenant import Tenant
from app.models.user import User

logger = logging.getLogger(__name__)


async def tokens_for_users(db: AsyncSession, user_ids: list[int]) -> list[DeviceToken]:
    if not user_ids:
        return []
    # Una cuenta en pausa no recibe avisos (services/account_closure.py).
    rows = await db.scalars(
        select(DeviceToken)
        .join(User, User.id == DeviceToken.user_id)
        .where(DeviceToken.user_id.in_(user_ids), User.paused_at.is_(None))
        # Un aviso puede ir a otro espacio de quien hace el pedido (core/spaces.py).
        .execution_options(tood_all_spaces=True)
    )
    return list(rows.all())


# Hasta cuántos celulares o navegadores reciben los avisos de una persona
# (decisión del usuario, 2026-12-12). Pasado el tope, deja de recibirlos el que
# hace más tiempo que no se abre.
MAX_DEVICES = 5


async def _same_person(db: AsyncSession, user_id: int) -> list[int]:
    """Las filas de la misma persona: sus espacios (core/spaces.py)."""
    uid = await db.scalar(select(User.firebase_uid).where(User.id == user_id)
                          .execution_options(tood_all_spaces=True))
    if uid is None:
        return [user_id]
    ids = await db.scalars(
        select(User.id).where(User.firebase_uid == uid, User.deleted_at.is_(None))
        .execution_options(tood_all_spaces=True)
    )
    found = list(ids.all())
    return found if user_id in found else [user_id, *found]


async def _upsert(db: AsyncSession, *, user_id: int, token: str, platform: str | None) -> DeviceToken:
    tenant_id = await db.scalar(select(User.tenant_id).where(User.id == user_id)
                                .execution_options(tood_all_spaces=True))
    existing = await db.scalar(select(DeviceToken).where(
        DeviceToken.token == token, DeviceToken.user_id == user_id))
    if existing:
        existing.tenant_id = tenant_id
        existing.platform = platform or existing.platform
        existing.last_seen_at = func.now()
        return existing
    row = DeviceToken(user_id=user_id, tenant_id=tenant_id, token=token, platform=platform)
    db.add(row)
    return row


async def _cap_devices(db: AsyncSession, ids: list[int], token: str) -> None:
    """Deja los MAX_DEVICES dispositivos de la persona abiertos más recientemente."""
    rows = (await db.execute(
        select(DeviceToken.token, func.max(DeviceToken.last_seen_at))
        .where(DeviceToken.user_id.in_(ids)).group_by(DeviceToken.token)
    )).all()
    if len(rows) <= MAX_DEVICES:
        return
    rest = [r for r in rows if r[0] != token]
    rest.sort(key=lambda r: (r[1] is not None, r[1] or 0))
    drop = [t for t, _ in rest[: len(rows) - MAX_DEVICES]]
    await db.execute(delete(DeviceToken).where(DeviceToken.user_id.in_(ids), DeviceToken.token.in_(drop)))


async def register_token(
    db: AsyncSession, *, user_id: int, tenant_id: int, token: str, platform: str | None,
    accounts: list[str] | None = None,
) -> DeviceToken:
    """Alta o refresco de un token para una cuenta, en todos sus espacios.

    El mismo navegador devuelve el mismo token siempre, así que registrarse dos
    veces tiene que ser idempotente. `accounts` son las cuentas (firebase_uid)
    que siguen con sesión en ese navegador: el token deja de ser de las demás.
    Sin la lista (un cliente viejo, o una sola cuenta), queda sólo a nombre de
    quien lo registra: es esa persona la que está mirando esa pantalla.

    Una persona con varios espacios lo recibe en todos (cada uno es su propia
    fila de `users`), y el aviso dice de cuál es.
    """
    mine = await _same_person(db, user_id)
    others = select(DeviceToken.id).where(DeviceToken.token == token, DeviceToken.user_id.not_in(mine))
    if accounts is not None:
        keep = select(User.id).where(User.firebase_uid.in_(accounts or [""]))
        others = others.where(DeviceToken.user_id.not_in(keep))
    await db.execute(delete(DeviceToken).where(DeviceToken.id.in_(others)))
    row = None
    for uid in mine:
        r = await _upsert(db, user_id=uid, token=token, platform=platform)
        if uid == user_id:
            row = r
    await db.flush()
    await _cap_devices(db, mine, token)
    await db.commit()
    await db.refresh(row)
    return row


async def unregister_token(db: AsyncSession, token: str, user_id: int | None = None) -> None:
    """Baja del dispositivo. Con `user_id`, sólo para esa cuenta (en todos sus
    espacios): las otras cuentas abiertas en el mismo celular siguen recibiendo
    sus avisos."""
    q = delete(DeviceToken).where(DeviceToken.token == token)
    if user_id is not None:
        q = q.where(DeviceToken.user_id.in_(await _same_person(db, user_id)))
    await db.execute(q)
    await db.commit()


async def _drop_tokens(db: AsyncSession, tokens: list[str]) -> None:
    if not tokens:
        return
    await db.execute(delete(DeviceToken).where(DeviceToken.token.in_(tokens)))
    await db.commit()
    logger.info("push: %d token(s) muertos eliminados", len(tokens))


async def send_to_users(
    db: AsyncSession,
    user_ids: list[int],
    *,
    title: str,
    body: str,
    path: str = "/shared",
) -> int:
    """Manda un aviso a todos los dispositivos de esos usuarios.

    Devuelve cuántos envíos salieron bien. Nunca levanta excepción: el que la
    llama está en medio de una operación que ya se commiteó.
    """
    rows = await tokens_for_users(db, user_ids)
    if not rows:
        return 0

    # `data` viaja además del `notification` porque es lo único que el service
    # worker puede leer para saber a dónde llevar al usuario cuando toca el
    # aviso. `fcm_options.link`, en cambio, exige una URL absoluta y HTTPS:
    # pasarle "/shared" hace que firebase-admin levante ValueError al ARMAR el
    # mensaje, antes de tocar la red. Por eso se construye desde FRONTEND_URL y
    # se omite cuando no es https (dev local): el service worker igual navega
    # con `data.url`.
    # Un celular con varias cuentas abiertas (frontend lib/accounts.ts) tiene el
    # mismo token en cada una: ahí el aviso dice de qué cuenta es, y al tocarlo
    # la app pasa a esa cuenta (`?cuenta=`, que lee lib/accounts.ts).
    shared = await _shared_tokens(db, [r.token for r in rows])
    who = await _accounts(db, [r.user_id for r in rows if r.token in shared])

    def build(row: DeviceToken) -> messaging.Message:
        t, url, data = title, path, {"url": path}
        if row.token in shared and row.user_id in who:
            uid, name, tenant_id = who[row.user_id]
            t = f"{name} · {title}" if name else title
            # `espacio`: dos espacios del mismo correo comparten el uid (core/spaces.py).
            url = f"{path}{'&' if '?' in path else '?'}cuenta={uid}&espacio={tenant_id}"
            data = {"url": url}
        row_link = f"{settings.FRONTEND_URL.rstrip('/')}{url}"
        opts = messaging.WebpushFCMOptions(link=row_link) if row_link.startswith("https://") else None
        return messaging.Message(
            token=row.token,
            notification=messaging.Notification(title=t, body=body),
            data=data,
            webpush=messaging.WebpushConfig(
                notification=messaging.WebpushNotification(
                    # Cada cuenta su `tag`: si no, el aviso de una reemplaza al de la otra.
                    title=t, body=body, icon="/icon", badge="/icon",
                    tag="registrapp" if row.token not in shared else f"registrapp-{row.user_id}",
                ),
                fcm_options=opts,
            ),
        )

    messages = [build(r) for r in rows]

    try:
        # `send_each` es sincrónico y hace I/O de red. Llamarlo derecho desde
        # acá trabaría el event loop de todo el backend mientras habla con
        # Google, así que va a un thread.
        response = await asyncio.to_thread(messaging.send_each, messages)
    except Exception:
        # FCM caído, credencial mal, proyecto sin Cloud Messaging habilitado.
        logger.exception("push: no se pudo enviar a %d dispositivo(s)", len(rows))
        return 0

    dead: list[str] = []
    for row, result in zip(rows, response.responses):
        if result.success:
            continue
        err = getattr(result.exception, "code", None) or str(result.exception)
        # Estos dos significan "este destino ya no existe", no "falló ahora".
        if err in ("registration-token-not-registered", "invalid-argument", "NOT_FOUND", "UNREGISTERED"):
            dead.append(row.token)
        else:
            logger.warning("push: fallo enviando a un dispositivo: %s", err)

    await _drop_tokens(db, dead)
    return response.success_count


async def _shared_tokens(db: AsyncSession, tokens: list[str]) -> set[str]:
    """Los tokens que están a nombre de más de una cuenta."""
    if not tokens:
        return set()
    rows = await db.execute(
        select(DeviceToken.token).where(DeviceToken.token.in_(set(tokens)))
        .group_by(DeviceToken.token).having(func.count() > 1))
    return {t for (t,) in rows.all()}


async def _accounts(db: AsyncSession, user_ids: list[int]) -> dict[int, tuple[str, str | None, int]]:
    """firebase_uid, nombre y id de la cuenta (el hogar o el negocio) de cada usuario."""
    from app.core.spaces import ALL_SPACES

    if not user_ids:
        return {}
    rows = await db.execute(
        select(User.id, User.firebase_uid, Tenant.name, Tenant.id).join(Tenant, Tenant.id == User.tenant_id)
        .where(User.id.in_(set(user_ids))).execution_options(**{ALL_SPACES: True}))
    return {uid: (fuid, name, tid) for uid, fuid, name, tid in rows.all()}
