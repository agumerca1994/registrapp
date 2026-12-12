"""Varios espacios (hogares o negocios) con un mismo login de Google.

Cada espacio de una persona es su propia fila en `users`, todas con el mismo
`firebase_uid` (único por `(firebase_uid, tenant_id)`). Así lo que ya es por
usuario sigue funcionando igual: el rol, el WhatsApp y su cuenta principal
(services/wa_accounts.py), los dispositivos para los avisos, los tokens del
conector y lo que cargó cada uno.

Lo único nuevo es este punto: en cada pedido de la app, de las filas de quien
pide se ve **sólo la del espacio elegido** (encabezado `X-Tood-Space`, el id
del tenant), o la de `space_default` si no se eligió. Va como un criterio de
carga sobre `User` para toda consulta de esa sesión, así los ~30 lugares que
buscan al usuario por `firebase_uid` no cambian y ninguno puede quedarse con
la fila de otro espacio. Las filas de las demás personas no se tocan.

Pedir un espacio que no es de esa persona no da error acá: la consulta no
encuentra la fila, y es lo mismo que un usuario que no existe (401/404).

Fuera de un pedido de la app (bot, conector, trabajos programados) no hay
espacio pedido y no se filtra nada: esos caminos buscan por id o por teléfono.
"""
from __future__ import annotations

from contextvars import ContextVar
from dataclasses import dataclass

from sqlalchemy import event, or_
from sqlalchemy.orm import Session, with_loader_criteria

HEADER = "x-tood-space"
MAX_SPACES = 3
# Opción de ejecución para la única consulta que necesita ver todos los espacios
# de quien pide: la lista para elegir (services/spaces.py).
ALL_SPACES = "tood_all_spaces"


@dataclass(frozen=True)
class SpaceRequest:
    firebase_uid: str
    tenant_id: int | None  # None = el espacio por defecto


_current: ContextVar[SpaceRequest | None] = ContextVar("tood_space", default=None)


def set_request(firebase_uid: str, raw: str | None):
    """Lo llama get_current_user con el encabezado del pedido."""
    tenant_id: int | None = None
    if raw and raw.strip().isdigit():
        tenant_id = int(raw.strip())
    return _current.set(SpaceRequest(firebase_uid, tenant_id))


def use(firebase_uid: str, tenant_id: int | None):
    """Para tests y scripts: como si el pedido hubiera elegido ese espacio."""
    return _current.set(SpaceRequest(firebase_uid, tenant_id))


def reset(token) -> None:
    _current.reset(token)


def current() -> SpaceRequest | None:
    return _current.get()


@event.listens_for(Session, "do_orm_execute")
def _only_the_chosen_space(state) -> None:
    req = _current.get()
    if req is None or not state.is_select or state.execution_options.get(ALL_SPACES):
        return
    from app.models.user import User

    chosen = User.tenant_id == req.tenant_id if req.tenant_id is not None else User.space_default.is_(True)
    state.statement = state.statement.options(
        with_loader_criteria(User, or_(User.firebase_uid != req.firebase_uid, chosen), include_aliases=True)
    )
