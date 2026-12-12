"""A qué cuenta va un mensaje cuando el número está en varias.

La misma persona puede vincular su WhatsApp en una cuenta de hogar y en otra de
negocio (frontend lib/accounts.ts, verificando el código en cada una). El bot es
uno solo, así que cada mensaje se reparte, en este orden:

1. Citar un mensaje del bot sigue en la cuenta de ese mensaje.
2. "de negocio" / "de casa" en el texto lo manda ahí (y se saca del texto).
3. "pasar a negocio" / "pasar a casa" cambia la cuenta principal.
4. La respuesta a "¿De cuál cuenta es?" elige la principal y carga lo que se
   había mandado.
5. Lo del negocio (una venta, el cierre, el stock, "cuánto vendí") va al negocio.
6. Un gasto o un ingreso va a la principal; sin principal, se pregunta.
7. Lo demás (deshacer, editar, contestar una pregunta) sigue la conversación:
   la cuenta del último mensaje, y si no hay, la principal.

Una foto, un PDF o un audio van a la principal; sin principal se pregunta y se
pide mandarlo de nuevo, porque no se puede volver a bajar después.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, replace
from datetime import datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.tenant import TENANT_KIND_BUSINESS, Tenant
from app.models.user import User
from app.models.wa_message import WaMessage
from app.services import wa_signup
from app.services.wa_bot import InboundMessage, _remember

ASK_REF = "r:acct"
ASK_MINUTES = 30
CONVERSATION_MINUTES = 30

_BUSINESS_WORDS = r"(?:negocio|local|comercio)"
_HOME_WORDS = r"(?:casa|hogar)"
_MARK_RE = re.compile(
    rf"\b(?:de|del|para|en)\s+(?:la\s+|el\s+|mi\s+)?(?P<w>{_BUSINESS_WORDS}|{_HOME_WORDS})\b", re.I)
_SWITCH_RE = re.compile(
    rf"^\s*(?:pas[aá]|pasar|pasame|cambi[aá]|cambiar|cambiame)\s+(?:a|al)\s+(?:la\s+|el\s+|mi\s+)?"
    rf"(?P<w>{_BUSINESS_WORDS}|{_HOME_WORDS})\s*[.!]?\s*$", re.I)


@dataclass
class Account:
    user: User
    kind: str
    name: str

    @property
    def business(self) -> bool:
        return self.kind == TENANT_KIND_BUSINESS

    @property
    def label(self) -> str:
        return f"{self.name} ({'negocio' if self.business else 'hogar'})"


@dataclass
class Route:
    """`user` es la cuenta elegida (y `inbound`, el mensaje a procesar, quizás sin
    la marca de cuenta). Sin `user`, `reply` es la respuesta y no se procesa nada.
    `prefix` va antes de las respuestas del bot."""
    user: User | None = None
    inbound: InboundMessage | None = None
    reply: str | None = None
    prefix: str | None = None


async def accounts_for(db: AsyncSession, users: list[User]) -> list[Account]:
    rows = await db.execute(select(Tenant.id, Tenant.kind, Tenant.name).where(
        Tenant.id.in_({u.tenant_id for u in users})))
    info = {tid: (kind, name) for tid, kind, name in rows.all()}
    return [Account(u, *info.get(u.tenant_id, ("household", "tu cuenta"))) for u in users]


def _pick_word(accs: list[Account], word: str) -> Account | None:
    business = word.lower() in ("negocio", "local", "comercio")
    return next((a for a in accs if a.business == business), None)


async def set_primary(db: AsyncSession, accs: list[Account], chosen: Account) -> None:
    ids = [a.user.id for a in accs]
    await db.execute(update(User).where(User.id.in_(ids)).values(wa_primary=False))
    await db.execute(update(User).where(User.id == chosen.user.id).values(wa_primary=True))
    for a in accs:
        a.user.wa_primary = a is chosen


def _question(accs: list[Account], *, resend: bool) -> str:
    lines = ["Tenés este número en más de una cuenta. ¿De cuál es?"]
    lines += [f"{i}. {a.label}" for i, a in enumerate(accs, 1)]
    if resend:
        lines.append("Contestame y después mandámelo de nuevo.")
    return "\n".join(lines)


async def _ask(db: AsyncSession, accs: list[Account], inbound: InboundMessage) -> Route:
    resend = inbound.kind != "text"
    owner = accs[0].user.id
    # El mensaje queda registrado (un reintento del webhook no vuelve a preguntar)
    # y la pregunta guarda lo que hay que cargar cuando se conteste.
    _remember(db, owner, "in", inbound.kind, wa_id=inbound.wa_id, text=inbound.text or None)
    _remember(db, owner, "out", "text", text=_question(accs, resend=resend), ref_type=ASK_REF,
              pending={"type": "acct_pick", "users": [a.user.id for a in accs],
                       "text": None if resend else inbound.text})
    await db.commit()
    return Route(reply=_question(accs, resend=resend))


async def _last(db: AsyncSession, ids: list[int], minutes: int) -> WaMessage | None:
    return await db.scalar(
        select(WaMessage).where(
            WaMessage.user_id.in_(ids),
            WaMessage.created_at >= datetime.now() - timedelta(minutes=minutes),
        ).order_by(WaMessage.id.desc()).limit(1))


def _answer(text: str, accs: list[Account]) -> Account | None:
    t = text.strip().lower().rstrip(".!")
    if t.isdigit() and 1 <= int(t) <= len(accs):
        return accs[int(t) - 1]
    for a in accs:
        if t and t == a.name.lower():
            return a
    if re.fullmatch(rf"(?:(?:el|la|mi|al|a)\s+)?{_BUSINESS_WORDS}", t):
        return _pick_word(accs, "negocio")
    if re.fullmatch(rf"(?:(?:el|la|mi|al|a)\s+)?{_HOME_WORDS}", t):
        return _pick_word(accs, "casa")
    return None


def _chosen_line(a: Account, other: Account | None) -> str:
    hint = ""
    if other is not None:
        hint = f" Si alguno es de {other.name}, decí «de {'negocio' if other.business else 'casa'}»."
    return f"Listo, los gastos van a {a.name}.{hint}"


async def route(db: AsyncSession, users: list[User], inbound: InboundMessage) -> Route:
    accs = await accounts_for(db, users)
    ids = [a.user.id for a in accs]
    by_id = {a.user.id: a for a in accs}
    primary = next((a for a in accs if a.user.wa_primary), None)
    text = (inbound.text or "").strip()

    # 1. Citar un mensaje sigue en su cuenta.
    if inbound.quoted_wa_id:
        quoted = await db.scalar(select(WaMessage.user_id).where(
            WaMessage.user_id.in_(ids), WaMessage.wa_message_id == inbound.quoted_wa_id).limit(1))
        if quoted in by_id:
            return Route(user=by_id[quoted].user, inbound=inbound)

    if inbound.kind == "text" and text:
        # 3. Cambiar la principal.
        sw = _SWITCH_RE.match(text)
        if sw:
            chosen = _pick_word(accs, sw.group("w"))
            if chosen is None:
                return Route(reply="No tenés una cuenta así vinculada a este número.")
            await set_primary(db, accs, chosen)
            await db.commit()
            return Route(reply=f"Listo, desde ahora los gastos van a {chosen.name}.")

        # 4. La respuesta a "¿De cuál cuenta es?".
        last = await _last(db, ids, ASK_MINUTES)
        if last is not None and last.ref_type == ASK_REF and (last.pending or {}).get("type") == "acct_pick":
            chosen = _answer(text, accs)
            if chosen is not None:
                await set_primary(db, accs, chosen)
                other = next((a for a in accs if a is not chosen), None)
                original = last.pending.get("text")
                last.pending = None
                await db.commit()
                line = _chosen_line(chosen, other)
                if not original:
                    return Route(reply=f"{line} Mandámelo de nuevo.")
                return Route(user=chosen.user, inbound=replace(inbound, text=original), prefix=line)

        # 2. "de negocio" / "de casa".
        mark = _MARK_RE.search(text)
        if mark:
            chosen = _pick_word(accs, mark.group("w"))
            if chosen is not None:
                cleaned = re.sub(r"\s{2,}", " ", (text[:mark.start()] + text[mark.end():])).strip(" ,.")
                return Route(user=chosen.user, inbound=replace(inbound, text=cleaned or text))

        kind = wa_signup.classify(text)
        business = next((a for a in accs if a.business), None)
        # 5. Lo del negocio.
        if kind in (wa_signup.BUSINESS, wa_signup.BUSINESS_HINT) and business is not None:
            return Route(user=business.user, inbound=inbound)
        # 6. Un gasto o un ingreso.
        if kind == wa_signup.HOME:
            if primary is not None:
                return Route(user=primary.user, inbound=inbound)
            return await _ask(db, accs, inbound)
        # 7. Sigue la conversación.
        last = await _last(db, ids, CONVERSATION_MINUTES)
        if last is not None and last.user_id in by_id:
            return Route(user=by_id[last.user_id].user, inbound=inbound)
        return Route(user=(primary or accs[0]).user, inbound=inbound)

    # Foto, PDF o audio.
    if primary is not None:
        return Route(user=primary.user, inbound=inbound)
    return await _ask(db, accs, inbound)


def linked_note(accs: list[Account]) -> str | None:
    """Lo que se le avisa al vincular el número en una cuenta más."""
    if len(accs) < 2:
        return None
    names = " y ".join(a.label for a in accs)
    return (f"Este número quedó vinculado a {names}. Lo de ventas va al negocio. "
            "Para los gastos te pregunto la primera vez a cuál van, y podés decir «de negocio» o «de casa».")
