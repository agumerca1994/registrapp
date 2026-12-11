"""Primeros pasos: un desafío o una rutina a la vez, según lo que ya se hizo.

Dos clases de paso (pedido del usuario, 2026-12-11):
- **Desafío**: se hace una vez, para aprender algo (vincular el WhatsApp, la
  primera lista de precios…). Está hecho cuando los datos lo dicen, se haya
  ofrecido o no.
- **Rutina**: aparece cuando se da su condición, para armar el hábito
  ("¿Vendiste algo?", el cierre de caja). Cuenta como aprendida la primera vez
  que, después de ofrecerla, pasó lo que pedía; desde ahí no vuelve.

Se muestra uno solo (la tarjeta de Inicio, o la de Ventas para un empleado) y
también sale como aviso al celular (`send_pushes`, cada 15 minutos), con tope
por día. "Después" lo posterga, "No" lo saca para siempre.

Qué pasos hay lo decide el catálogo de cada tipo de cuenta (`CATALOGS`): el
del negocio está en services/business/challenges.py y el del hogar arranca
vacío. Todos los umbrales están en `PARAMS`.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Awaitable, Callable

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.challenge import ChallengePush, ChallengeState
from app.models.device_token import DeviceToken
from app.models.tenant import Tenant
from app.models.user import User, UserRole
from app.services.clock import AR_TZ, BUSINESS_DAY_CUTOFF_HOUR

logger = logging.getLogger(__name__)

PARAMS = {
    # Horario de atención mientras no hay ventas para deducirlo. Arranca a las 8
    # y no a las 5 (el corte del día de negocio): si no, a las 6 ya habría un aviso.
    "open_hour": 8,
    "close_hour": 20,
    # Deducir el horario de las ventas: hace falta esta cantidad de tickets en la ventana.
    "hours_min_tickets": 40,
    "hours_window_days": 28,
    # Rutinas de venta.
    "idle_ask_hours": 1,        # sin cargar nada → "¿Vendiste algo?"
    "idle_close_hours": 3,      # sin ventas → cierre
    "morning_hours": 3,         # primeras horas del día: cierre de ayer si quedó sin hacer
    # Otras rutinas.
    "no_expense_days": 4,
    "stock_weekdays": (0, 4),   # lunes y viernes
    "restock_days": 10,
    # Avisos.
    "push_per_day": 3,
    "push_gap_minutes": 60,     # entre dos avisos de la misma rutina
    "challenge_push_hour": 10,  # un desafío sale una vez por día, a esta hora
    "push_until_hour": 22,      # no se avisa más tarde (aunque falte el cierre)
    # Postergar.
    "snooze_routine_hours": 2,
    "snooze_challenge_hours": 20,
}

ROUTINE = "routine"
CHALLENGE = "challenge"
STAFF = "staff"   # cualquier miembro, empleados incluidos
OWNER = "owner"   # dueño y socios


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


@dataclass
class Offer:
    """Lo que la condición del paso decidió mostrar. Lo que queda en None sale del paso."""
    title: str | None = None
    body: str | None = None
    href: str | None = None
    action: str | None = None      # "push" | "copy" | "compras"
    copy_text: str | None = None
    cta: str | None = None


@dataclass(frozen=True)
class Step:
    key: str
    kind: str
    audience: str
    min_day: int
    title: str
    body: str
    cta: str
    offer: Callable[["Ctx"], Awaitable[Offer | None]]
    # Desafío: (ctx) → hecho según los datos. Rutina: (ctx, desde) → pasó lo pedido después de ofrecerla.
    done: Callable[..., Awaitable[bool]]
    href: str | None = None
    action: str | None = None


@dataclass
class Catalog:
    steps: list[Step]
    # Días desde que la cuenta arrancó (para el negocio, desde la primera venta).
    # Negativo: todavía nada (el negocio sin ventas ve la bienvenida).
    day_index: Callable[["Ctx"], Awaitable[int]]
    # Lo que se calcula una vez antes de mirar los pasos (el horario del negocio).
    prepare: Callable[["Ctx"], Awaitable[None]] | None = None


class Ctx:
    """Lo que necesita cada condición, con lo consultado guardado para no repetirlo."""

    def __init__(self, db: AsyncSession, user: User, tenant_id: int, tenant_kind: str,
                 now: datetime | None = None):
        self.db = db
        self.user = user
        self.user_id = user.id
        self.tenant_id = tenant_id
        self.tenant_kind = tenant_kind
        self.is_employee = getattr(user.role, "value", user.role) == UserRole.employee.value
        self.now = now or utcnow()  # UTC sin zona, como las columnas
        self.now_ar = self.now.replace(tzinfo=timezone.utc).astimezone(AR_TZ)
        self.today = (self.now_ar - timedelta(hours=BUSINESS_DAY_CUTOFF_HOUR)).date()
        h = self.now_ar.hour + self.now_ar.minute / 60
        # Pasada la medianoche sigue siendo el día anterior: 1:30 son las 25,5.
        self.hour = h + 24 if h < BUSINESS_DAY_CUTOFF_HOUR else h
        self.open_hour: float = PARAMS["open_hour"]
        self.close_hour: float = PARAMS["close_hour"]
        self._memo: dict = {}

    async def memo(self, key: str, fn: Callable[[], Awaitable]):
        if key not in self._memo:
            self._memo[key] = await fn()
        return self._memo[key]

    @property
    def in_hours(self) -> bool:
        return self.open_hour <= self.hour < self.close_hour

    @property
    def after_close(self) -> bool:
        return self.hour >= self.close_hour

    def ar_to_utc(self, local: datetime) -> datetime:
        return local.replace(tzinfo=AR_TZ).astimezone(timezone.utc).replace(tzinfo=None)

    def hour_today_utc(self, hour: float) -> datetime:
        """La hora `hour` del día de negocio de hoy, en UTC (25 = la 1 del día siguiente)."""
        base = datetime(self.today.year, self.today.month, self.today.day)
        return self.ar_to_utc(base + timedelta(hours=hour))


def _catalogs() -> dict[str, Catalog]:
    from app.services.business.challenges import CATALOG as BUSINESS
    return {"business": BUSINESS, "household": Catalog(steps=[], day_index=_no_day)}


async def _no_day(ctx: Ctx) -> int:
    return -1


def _step_out(step: Step, offer: Offer) -> dict:
    return {
        "key": step.key, "kind": step.kind,
        "title": offer.title or step.title, "body": offer.body or step.body,
        "cta": offer.cta or step.cta, "href": offer.href or step.href,
        "action": offer.action or step.action, "copy_text": offer.copy_text,
    }


async def _states(db: AsyncSession, user_id: int, tenant_id: int) -> dict[str, ChallengeState]:
    rows = (await db.scalars(select(ChallengeState).where(
        ChallengeState.user_id == user_id, ChallengeState.tenant_id == tenant_id))).all()
    return {r.key: r for r in rows}


def _state(db: AsyncSession, states: dict[str, ChallengeState], ctx: Ctx, key: str) -> ChallengeState:
    st = states.get(key)
    if st is None:
        st = ChallengeState(tenant_id=ctx.tenant_id, user_id=ctx.user_id, key=key)
        db.add(st)
        states[key] = st
    return st


async def next_step(db: AsyncSession, user: User, tenant_kind: str, *,
                    now: datetime | None = None, catalog: Catalog | None = None,
                    skip: set[str] = frozenset(), mark: bool = True) -> dict:
    """El paso a mostrar (o None) y los que se acaban de completar después de ofrecerse.

    Marca hecho lo que los datos ya dicen y, con `mark`, anota cuándo se ofreció
    por primera vez lo que devuelve. Sin `mark` (los avisos) lo anota quien lo
    muestra: calcularlo no es ofrecerlo, y una rutina sólo se aprende si se vio. No commitea.
    """
    catalog = catalog or _catalogs().get(tenant_kind)
    out = {"step": None, "celebrate": []}
    if catalog is None or not catalog.steps:
        return out
    ctx = Ctx(db, user, user.tenant_id, tenant_kind, now)
    day = await catalog.day_index(ctx)
    if day < 0:
        return out
    if catalog.prepare:
        await catalog.prepare(ctx)
    states = await _states(db, user.id, user.tenant_id)

    ordered = [s for s in catalog.steps if s.kind == ROUTINE] + [s for s in catalog.steps if s.kind == CHALLENGE]
    for step in ordered:
        if (step.audience == OWNER and ctx.is_employee) or step.key in skip:
            continue
        st = states.get(step.key)
        if st is not None and (st.done_at or st.dismissed_at):
            continue
        if step.kind == ROUTINE:
            if st is not None and st.first_offered_at and await step.done(ctx, st.first_offered_at):
                st.done_at = ctx.now
                out["celebrate"].append({"key": step.key, "title": step.title})
                continue
        elif await step.done(ctx):
            st = _state(db, states, ctx, step.key)
            if st.first_offered_at is not None:
                out["celebrate"].append({"key": step.key, "title": step.title})
            st.done_at = ctx.now
            continue
        if st is not None and st.snoozed_until and st.snoozed_until > ctx.now:
            continue
        if step.min_day > day:
            continue
        offer = await step.offer(ctx)
        if offer is None:
            continue
        if mark:
            await mark_offered(db, user, step.key, now=ctx.now, states=states)
        out["step"] = _step_out(step, offer)
        break
    await db.flush()
    return out


async def mark_offered(db: AsyncSession, user: User, key: str, *, now: datetime,
                       states: dict[str, ChallengeState] | None = None) -> None:
    st = states.get(key) if states is not None else None
    if st is None:
        st = await _get_or_new(db, user, key)
        if states is not None:
            states[key] = st
    if st.first_offered_at is None:
        st.first_offered_at = now


def find_step(tenant_kind: str, key: str) -> Step | None:
    catalog = _catalogs().get(tenant_kind)
    return next((s for s in catalog.steps if s.key == key), None) if catalog else None


async def snooze(db: AsyncSession, user: User, tenant_kind: str, key: str, *, now: datetime | None = None) -> None:
    step = find_step(tenant_kind, key)
    if step is None:
        return
    now = now or utcnow()
    hours = PARAMS["snooze_routine_hours"] if step.kind == ROUTINE else PARAMS["snooze_challenge_hours"]
    st = await _get_or_new(db, user, key)
    st.snoozed_until = now + timedelta(hours=hours)
    await db.flush()


async def dismiss(db: AsyncSession, user: User, tenant_kind: str, key: str, *, now: datetime | None = None) -> None:
    if find_step(tenant_kind, key) is None:
        return
    st = await _get_or_new(db, user, key)
    st.dismissed_at = now or utcnow()
    await db.flush()


async def reset(db: AsyncSession, user: User) -> None:
    await db.execute(delete(ChallengeState).where(
        ChallengeState.user_id == user.id, ChallengeState.tenant_id == user.tenant_id))
    await db.flush()


async def _get_or_new(db: AsyncSession, user: User, key: str) -> ChallengeState:
    st = await db.scalar(select(ChallengeState).where(
        ChallengeState.user_id == user.id, ChallengeState.tenant_id == user.tenant_id,
        ChallengeState.key == key))
    if st is None:
        st = ChallengeState(tenant_id=user.tenant_id, user_id=user.id, key=key)
        db.add(st)
    return st


# ── Avisos ────────────────────────────────────────────────────────────────

async def _push_users(db: AsyncSession) -> list[tuple[int, str]]:
    """Quien puede recibir un aviso: con un dispositivo registrado, sin pausa ni baja."""
    catalogs = _catalogs()
    rows = (await db.execute(
        select(User.id, Tenant.kind).join(Tenant, Tenant.id == User.tenant_id)
        .where(User.id.in_(select(DeviceToken.user_id)),
               User.paused_at.is_(None), User.deleted_at.is_(None))
    )).all()
    return [(uid, kind) for uid, kind in rows if kind in catalogs and catalogs[kind].steps]


async def push_for_user(db: AsyncSession, user: User, tenant_kind: str, *, now: datetime | None = None) -> str | None:
    """Manda el aviso que corresponda ahora a esta persona, si corresponde. Devuelve la clave o None."""
    from app.services import push

    now = now or utcnow()
    ctx = Ctx(db, user, user.tenant_id, tenant_kind, now)
    if not (PARAMS["open_hour"] <= ctx.hour < PARAMS["push_until_hour"]):
        return None
    day_start = ctx.hour_today_utc(BUSINESS_DAY_CUTOFF_HOUR)
    sent_today = (await db.execute(select(ChallengePush.key, ChallengePush.sent_at).where(
        ChallengePush.user_id == user.id, ChallengePush.sent_at >= day_start))).all()
    if len(sent_today) >= PARAMS["push_per_day"]:
        return None

    result = await next_step(db, user, tenant_kind, now=now, mark=False)
    step = result["step"]
    if step is None or step["action"] == "push":
        return None
    if step["kind"] == ROUTINE:
        last = max((t for k, t in sent_today if k == step["key"]), default=None)
        if last and now - last < timedelta(minutes=PARAMS["push_gap_minutes"]):
            return None
    else:
        if int(ctx.hour) != PARAMS["challenge_push_hour"]:
            return None
        challenge_keys = {s.key for s in _catalogs()[tenant_kind].steps if s.kind == CHALLENGE}
        if any(k in challenge_keys for k, _ in sent_today):
            return None
    # El aviso lleva a la pantalla de la tarjeta si el paso no tiene una propia
    # (o si es un link de afuera, como el chat del bot).
    home = "/ventas" if ctx.is_employee else "/dashboard"
    href = step["href"] if step["href"] and step["href"].startswith("/") else home
    sent = await push.send_to_users(db, [user.id], title=step["title"], body=step["body"], path=href)
    if not sent:
        return None
    db.add(ChallengePush(user_id=user.id, key=step["key"], sent_at=now))
    await mark_offered(db, user, step["key"], now=now)
    await db.flush()
    return step["key"]


async def send_pushes(db: AsyncSession, *, now: datetime | None = None) -> int:
    """Un aviso por persona, si le toca. Lo llama un trabajo cada 15 minutos."""
    sent = 0
    for user_id, kind in await _push_users(db):
        try:
            # Se vuelve a leer en cada vuelta: después de un commit el anterior queda vencido.
            user = await db.get(User, user_id)
            if user is not None and await push_for_user(db, user, kind, now=now):
                sent += 1
            await db.commit()
        except Exception:
            await db.rollback()
            logger.exception("primeros pasos: falló el aviso del usuario %s", user_id)
    return sent
