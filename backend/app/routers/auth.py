import logging
from typing import Literal
import secrets
import string
from datetime import datetime, timedelta

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.database import get_db
from app.core.firebase import get_current_user
from app.core.access import deny_employee
from app.services import account_closure
from app.services import contacts as contacts_service
from app.services import people as people_service
from app.services import tenants as tenants_service
from app.services import user_directory
from app.models.shared_expense import SharedExpenseSplit
from app.models.tenant import TENANT_KIND_BUSINESS, Tenant
from app.models.user import User, UserRole
from app.routers.shared_expenses import _normalize_phone
from app.schemas.user import PersonOut, UserJoinTenant, UserOut, UserRegister

router = APIRouter(prefix="/auth", tags=["auth"])
logger = logging.getLogger(__name__)

MAX_WHATSAPP_VERIFY_ATTEMPTS = 5


def _generate_tenant_code() -> str:
    # `secrets`, no `random`: este código es una credencial al portador sin
    # segundo factor — `POST /auth/join` con el código da acceso completo al
    # historial financiero del hogar. El Mersenne Twister de `random` es
    # determinista y su estado se reconstruye observando salidas suficientes,
    # así que códigos emitidos cerca en la secuencia se vuelven predecibles.
    chars = string.ascii_uppercase + string.digits
    return "".join(secrets.choice(chars) for _ in range(8))


# Movidos a services/tenants.py; los nombres viejos quedan por compatibilidad.
_TENANT_DATA_MODELS = tenants_service.TENANT_DATA_MODELS
_tenant_has_data = tenants_service.tenant_has_data


async def _assert_can_leave_current_tenant(user: User, db: AsyncSession) -> None:
    """Guard for the branch of register/join that re-tenants an existing user.

    That branch exists for the user who left a household (or was removed) and
    is parked in the empty tenant `_move_to_new_solo_tenant` gave them. It used
    to be gated on member count alone, which let a *solo* user with a fully
    loaded household create or join another one: the row moves, the old tenant
    stays behind with every income, expense and card in it, and nothing about
    the request looks like data loss. Being alone in a household is not the
    same as not having one — what makes it safe to walk away is that there's
    nothing to leave behind.
    """
    member_count = await db.scalar(
        select(func.count()).select_from(User).where(User.tenant_id == user.tenant_id)
    )
    if member_count > 1:
        raise HTTPException(status_code=400, detail="Ya sos parte de un hogar activo")
    if await _tenant_has_data(db, user.tenant_id):
        raise HTTPException(
            status_code=400,
            detail="Ya tenés un hogar con datos cargados. Si querés cambiar de hogar, "
                   "salí del actual desde Configuración.",
        )


async def _link_pending_splits(user: User, db: AsyncSession) -> None:
    """Auto-link shared expense splits invited to this email when user registers."""
    # `func.lower` en los dos lados: `_find_user_by_email` normaliza y esto no,
    # así que alguien invitado a "Juan.Perez@Gmail.com" que entra como
    # "juan.perez@gmail.com" no se vinculaba nunca — y el fallo es silencioso,
    # simplemente el gasto no aparece.
    #
    # Deliberadamente no matchea por teléfono: al registrarse el número todavía
    # no está verificado. Ese caso lo cubre la cláusula 3 de `_load_q` una vez
    # que lo verifica.
    splits = (await db.scalars(
        select(SharedExpenseSplit).where(
            func.lower(SharedExpenseSplit.invite_email) == (user.email or "").strip().lower(),
            SharedExpenseSplit.user_id.is_(None),
        )
    )).all()
    for split in splits:
        split.user_id = user.id
        split.member_name = user.display_name or user.email
        split.invite_token = None
        split.invite_expires_at = None
    # Idem: los contactos que lo tenían por mail pasan a estar linkeados.
    await contacts_service.link_contact_to_user(db, user=user)


class WhatsAppLinkRequest(BaseModel):
    phone: str


class WhatsAppVerifyRequest(BaseModel):
    phone: str
    code: str


@router.post("/register", response_model=UserOut, status_code=status.HTTP_201_CREATED)
async def register(
    body: UserRegister,
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if body.kind == TENANT_KIND_BUSINESS and not settings.BUSINESS_SIGNUP_ENABLED:
        raise HTTPException(status_code=403, detail="El alta de negocios todavía no está abierta")

    existing = await db.scalar(
        select(User).where(User.firebase_uid == firebase_user["uid"])
    )
    if existing:
        await _assert_can_leave_current_tenant(existing, db)
        new_t = Tenant(name=body.tenant_name, code=_generate_tenant_code(), kind=body.kind)
        db.add(new_t)
        await db.flush()
        if body.kind == TENANT_KIND_BUSINESS:
            await tenants_service.seed_business_categories(db, new_t.id)
        existing.tenant_id = new_t.id
        existing.role = UserRole.admin
        await db.commit()
        return await db.scalar(
            select(User).options(selectinload(User.tenant)).where(User.id == existing.id)
        )

    tenant = Tenant(name=body.tenant_name, code=_generate_tenant_code(), kind=body.kind)
    db.add(tenant)
    await db.flush()
    if body.kind == TENANT_KIND_BUSINESS:
        await tenants_service.seed_business_categories(db, tenant.id)

    user = User(
        firebase_uid=firebase_user["uid"],
        tenant_id=tenant.id,
        email=firebase_user.get("email", ""),
        first_name=(body.first_name or "").strip() or None,
        last_name=(body.last_name or "").strip() or None,
        display_name=compose_display_name(
            body.first_name, body.last_name,
            body.display_name or firebase_user.get("name"),
        ),
        phone_number=body.phone_number,
        role=UserRole.admin,
        whatsapp_gate_pending=True,
    )
    if body.alias:
        try:
            alias = user_directory.validate_alias(body.alias)
        except user_directory.AliasError as e:
            raise HTTPException(status_code=400, detail=str(e))
        if await user_directory.alias_taken(db, alias):
            raise HTTPException(status_code=409, detail="Ese alias ya está en uso.")
        user.alias = alias

    db.add(user)
    await db.flush()
    await _link_pending_splits(user, db)
    await db.commit()
    await db.refresh(user)
    await db.refresh(tenant)
    user = await db.scalar(
        select(User).options(selectinload(User.tenant)).where(User.id == user.id)
    )
    return user


@router.post("/join", response_model=UserOut, status_code=status.HTTP_201_CREATED)
async def join_tenant(
    body: UserJoinTenant,
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    existing = await db.scalar(
        select(User).where(User.firebase_uid == firebase_user["uid"])
    )
    if existing:
        await _assert_can_leave_current_tenant(existing, db)

    tenant = await db.scalar(select(Tenant).where(Tenant.code == body.tenant_code.strip().upper()))
    if not tenant:
        raise HTTPException(status_code=404, detail="No hay ningún hogar con ese código. Revisalo y probá de nuevo.")
    # A un negocio se entra como empleado: el código circula por el mostrador,
    # y quien lo usa no tiene por qué ver los números. El dueño lo hace socio
    # (PATCH /auth/members/{id}/role).
    role = UserRole.employee if tenant.kind == TENANT_KIND_BUSINESS else UserRole.member

    if existing:
        existing.tenant_id = tenant.id
        existing.role = role
        await db.commit()
        return await db.scalar(
            select(User).options(selectinload(User.tenant)).where(User.id == existing.id)
        )

    user = User(
        firebase_uid=firebase_user["uid"],
        tenant_id=tenant.id,
        email=firebase_user.get("email", ""),
        first_name=(body.first_name or "").strip() or None,
        last_name=(body.last_name or "").strip() or None,
        display_name=compose_display_name(
            body.first_name, body.last_name,
            body.display_name or firebase_user.get("name"),
        ),
        phone_number=body.phone_number,
        role=role,
        whatsapp_gate_pending=True,
    )
    if body.alias:
        try:
            alias = user_directory.validate_alias(body.alias)
        except user_directory.AliasError as e:
            raise HTTPException(status_code=400, detail=str(e))
        if await user_directory.alias_taken(db, alias):
            raise HTTPException(status_code=409, detail="Ese alias ya está en uso.")
        user.alias = alias

    db.add(user)
    await db.flush()
    await _link_pending_splits(user, db)
    await db.commit()
    user = await db.scalar(
        select(User).options(selectinload(User.tenant)).where(User.id == user.id)
    )
    return user


@router.get("/me", response_model=UserOut)
async def me(
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    user = await db.scalar(
        select(User).options(selectinload(User.tenant)).where(User.firebase_uid == firebase_user["uid"])
    )
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado. Registrate primero.")
    return user


def compose_display_name(first: str | None, last: str | None, fallback: str | None = None) -> str | None:
    """`display_name` a partir de nombre y apellido.

    Se guarda derivado y no se compone al leer: es la clave por la que busca el
    directorio, la que agrupa `personKey()` y la que quedó escrita en los splits
    ya creados.
    """
    full = " ".join(x.strip() for x in (first, last) if x and x.strip())
    return full or (fallback.strip() if fallback and fallback.strip() else None)


class ProfileUpdate(BaseModel):
    first_name: str | None = Field(default=None, max_length=60)
    last_name: str | None = Field(default=None, max_length=60)
    display_name: str | None = Field(default=None, max_length=120)
    alias: str | None = Field(default=None, max_length=30)
    discoverable: bool | None = None
    whatsapp_notifications: bool | None = None


@router.patch("/me", response_model=UserOut)
async def update_me(
    body: ProfileUpdate,
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Editar el propio perfil: nombre, alias y visibilidad.

    Hasta ahora no había ninguna forma de cambiarse el nombre.

    `alias=""` lo borra (volvés a no tener). Un alias tomado devuelve **409**,
    no 400: para el frontend "inválido" y "ya está en uso" son dos mensajes
    distintos y sólo el segundo se arregla probando otro.
    """
    user = await db.scalar(select(User).where(User.firebase_uid == firebase_user["uid"]))
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")

    fields = body.model_dump(exclude_unset=True)

    if "first_name" in fields or "last_name" in fields:
        first = fields.get("first_name", user.first_name)
        last = fields.get("last_name", user.last_name)
        if not (first or "").strip():
            raise HTTPException(status_code=400, detail="El nombre no puede quedar vacío.")
        user.first_name = (first or "").strip() or None
        user.last_name = (last or "").strip() or None
        user.display_name = compose_display_name(user.first_name, user.last_name)
    elif "display_name" in fields:
        # Sigue aceptándose suelto por si algún cliente viejo lo manda así.
        name = (fields["display_name"] or "").strip()
        if not name:
            raise HTTPException(status_code=400, detail="El nombre no puede quedar vacío.")
        user.display_name = name

    if "alias" in fields:
        raw = (fields["alias"] or "").strip()
        if not raw:
            user.alias = None
        else:
            try:
                alias = user_directory.validate_alias(raw)
            except user_directory.AliasError as e:
                raise HTTPException(status_code=400, detail=str(e))
            if await user_directory.alias_taken(db, alias, exclude_user_id=user.id):
                raise HTTPException(status_code=409, detail="Ese alias ya está en uso.")
            user.alias = alias

    if "discoverable" in fields and fields["discoverable"] is not None:
        user.discoverable = fields["discoverable"]

    if "whatsapp_notifications" in fields and fields["whatsapp_notifications"] is not None:
        user.whatsapp_notifications = fields["whatsapp_notifications"]

    await db.commit()
    # Re-seleccionar con selectinload: `UserOut.tenant_code` lee la relación, y
    # sin esto revienta con MissingGreenlet al serializar.
    return await db.scalar(
        select(User).options(selectinload(User.tenant)).where(User.id == user.id)
    )


class TenantUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=120)


@router.patch("/tenant", response_model=UserOut)
async def rename_tenant(
    body: TenantUpdate,
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Renombrar el hogar. Sólo un admin.

    Devuelve `UserOut` y no el tenant porque es lo que el frontend ya tiene en
    contexto: así refresca todo con la respuesta, sin un segundo pedido.
    """
    user = await db.scalar(select(User).where(User.firebase_uid == firebase_user["uid"]))
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    if user.role != UserRole.admin:
        raise HTTPException(status_code=403, detail="Sólo un administrador puede renombrar el hogar.")
    tenant = await db.get(Tenant, user.tenant_id)
    if not tenant:
        raise HTTPException(status_code=404, detail="Hogar no encontrado")
    tenant.name = body.name.strip()
    await db.commit()
    return await db.scalar(
        select(User).options(selectinload(User.tenant)).where(User.id == user.id)
    )


@router.get("/alias-available")
async def alias_available(
    alias: str,
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Para que el formulario avise antes de guardar."""
    user = await db.scalar(select(User).where(User.firebase_uid == firebase_user["uid"]))
    try:
        normalized = user_directory.validate_alias(alias)
    except user_directory.AliasError as e:
        return {"available": False, "reason": str(e)}
    taken = await user_directory.alias_taken(
        db, normalized, exclude_user_id=user.id if user else None
    )
    return {
        "available": not taken,
        "reason": "Ese alias ya está en uso." if taken else None,
        "alias": normalized,
    }


@router.post("/me/link-whatsapp")
async def link_whatsapp(
    body: WhatsAppLinkRequest,
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    user = await db.scalar(select(User).where(User.firebase_uid == firebase_user["uid"]))
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")

    code = f"{secrets.randbelow(1000000):06d}"
    user.whatsapp_verify_code = code
    user.whatsapp_verify_expires = datetime.utcnow() + timedelta(minutes=10)
    # Guardar a qué teléfono se mandó el código. Sin esto `verify_whatsapp`
    # aceptaba cualquier número que le pasaran junto al código: pedías el código
    # a tu propio número y verificabas con el de otra persona, quedándote con su
    # `whatsapp_phone` — que es clave de autorización para las invitaciones de
    # gastos compartidos y para resolver el webhook entrante.
    user.whatsapp_pending_phone = _normalize_phone(body.phone)
    user.whatsapp_verify_attempts = 0
    await db.commit()

    if not settings.EVOLUTION_API_URL or not settings.EVOLUTION_INSTANCE:
        logger.error("Evolution API not configured")
        raise HTTPException(status_code=503, detail="WhatsApp no está disponible en este momento. Probá más tarde.")

    from app.routers.shared_expenses import _resolve_whatsapp_jid

    url = f"{settings.EVOLUTION_API_URL}/message/sendText/{settings.EVOLUTION_INSTANCE}"
    headers = {"apikey": settings.EVOLUTION_API_KEY, "Content-Type": "application/json"}
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resolved = await _resolve_whatsapp_jid(client, body.phone)
            target = resolved or body.phone.lstrip("+")
            payload = {
                "number": target,
                "text": (
                    f"Tu código de tood es *{code}*.\n"
                    "_Vale por 10 minutos._"
                ),
            }
            resp = await client.post(url, json=payload, headers=headers)
            if resp.status_code >= 400:
                logger.error(
                    "Evolution rechazó el código para %s: HTTP %s %s",
                    target, resp.status_code, resp.text[:200],
                )
                raise HTTPException(status_code=502, detail=f"No se pudo enviar el código ({resp.status_code}). Probá de nuevo en unos minutos.")
    except httpx.RequestError as e:
        logger.error(f"Evolution API connection error: {e}")
        raise HTTPException(status_code=502, detail="No se pudo conectar con WhatsApp")

    # Un 2xx de Evolution significa "lo acepté", NO "lo entregué": con la
    # instancia desconectada de WhatsApp responde igual y el mensaje no sale
    # nunca. Ese es exactamente el reporte de "no puedo vincular mi número" que
    # no dejaba ni un rastro en los logs — no fallaba nada, simplemente no
    # llegaba. Se registra el resultado para que la próxima se pueda ver.
    if resolved is None:
        logger.warning(
            "WhatsApp: el número %s no resolvió en Evolution; el código se mandó a ciegas",
            target,
        )
    else:
        logger.info("WhatsApp: código enviado a %s (resuelto)", target)

    return {"message": "Codigo enviado", "resolved": resolved is not None}


@router.post("/me/verify-whatsapp", response_model=UserOut)
async def verify_whatsapp(
    body: WhatsAppVerifyRequest,
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    user = await db.scalar(select(User).where(User.firebase_uid == firebase_user["uid"]))
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")

    # `body.phone` se ignora a propósito: el número que vale es el que
    # `link_whatsapp` guardó cuando mandó el código. El campo se sigue aceptando
    # para no romper al frontend, que lo manda.
    if (
        not user.whatsapp_verify_code
        or not user.whatsapp_pending_phone
        or not user.whatsapp_verify_expires
        or user.whatsapp_verify_expires < datetime.utcnow()
    ):
        raise HTTPException(status_code=400, detail="El código es incorrecto o venció.")

    # Sin contador de intentos, 6 dígitos con 10 minutos de validez se agotan por
    # fuerza bruta bien dentro de la ventana.
    if user.whatsapp_verify_attempts >= MAX_WHATSAPP_VERIFY_ATTEMPTS:
        user.whatsapp_verify_code = None
        user.whatsapp_pending_phone = None
        await db.commit()
        raise HTTPException(status_code=429, detail="Demasiados intentos, pedí un código nuevo")

    if not secrets.compare_digest(user.whatsapp_verify_code, body.code):
        user.whatsapp_verify_attempts += 1
        await db.commit()
        raise HTTPException(status_code=400, detail="El código es incorrecto o venció.")

    user.whatsapp_phone = user.whatsapp_pending_phone
    user.whatsapp_pending_phone = None
    user.whatsapp_verify_code = None
    user.whatsapp_verify_expires = None
    user.whatsapp_verify_attempts = 0
    user.whatsapp_gate_pending = False
    await db.commit()
    user = await db.scalar(
        select(User).options(selectinload(User.tenant)).where(User.id == user.id)
    )

    if settings.EVOLUTION_API_URL and settings.EVOLUTION_INSTANCE:
        welcome = (
            "Bienvenido/a a tood!\n\n"
            "Tu WhatsApp quedo vinculado exitosamente.\n\n"
            "Como registrar un gasto:\n"
            "Envia un mensaje con el formato:\n"
            "monto categoria\n\n"
            "Ejemplos:\n"
            "15000 supermercado\n"
            "2500 nafta"
        )
        # El mismo número en otra cuenta (hogar y negocio): se dice cómo se reparten.
        from app.services import wa_accounts
        from app.services.participants import find_users_by_phone

        note = wa_accounts.linked_note(
            await wa_accounts.accounts_for(db, await find_users_by_phone(user.whatsapp_phone or "", db)))
        if note:
            welcome = f"{welcome}\n\n{note}"
        try:
            async with httpx.AsyncClient(timeout=10) as client:
                await client.post(
                    f"{settings.EVOLUTION_API_URL}/message/sendText/{settings.EVOLUTION_INSTANCE}",
                    json={"number": body.phone, "text": welcome},
                    headers={"apikey": settings.EVOLUTION_API_KEY, "Content-Type": "application/json"},
                )
        except Exception:
            pass

    return user


@router.delete("/me/whatsapp", status_code=204)
async def unlink_whatsapp(
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    user = await db.scalar(select(User).where(User.firebase_uid == firebase_user["uid"]))
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    user.whatsapp_phone = None
    user.whatsapp_verify_code = None
    user.whatsapp_verify_expires = None
    await db.commit()


@router.post("/me/skip-whatsapp-gate", response_model=UserOut)
async def skip_whatsapp_gate(
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Escape hatch for the mandatory onboarding WhatsApp gate: lets a new
    user into the app without verifying (e.g. Evolution API is down, or the
    OTP never arrived). They can still link/verify later from Configuracion,
    which is unaffected by this — it does not touch whatsapp_phone.
    """
    user = await db.scalar(select(User).where(User.firebase_uid == firebase_user["uid"]))
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    user.whatsapp_gate_pending = False
    await db.commit()
    return await db.scalar(
        select(User).options(selectinload(User.tenant)).where(User.id == user.id)
    )


# El resto de /auth es del propio usuario y un empleado lo usa (ver main.py);
# la lista de miembros no: es el organigrama del negocio.
@router.get("/members", response_model=list[UserOut], dependencies=[Depends(deny_employee)])
async def list_members(
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    user = await db.scalar(select(User).where(User.firebase_uid == firebase_user["uid"]))
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    result = await db.scalars(
        select(User)
        .where(User.tenant_id == user.tenant_id)
        .options(selectinload(User.tenant))
        .order_by(User.created_at)
    )
    return result.all()

async def _move_to_new_solo_tenant(user: User, db: AsyncSession) -> None:
    new_tenant = Tenant(name="", code=_generate_tenant_code())
    db.add(new_tenant)
    await db.flush()
    user.tenant_id = new_tenant.id
    user.role = UserRole.admin


@router.get("/people", response_model=list[PersonOut], dependencies=[Depends(deny_employee)])
async def list_people(
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Los nombres para mostrar quién cargó cada cosa. Incluye a quien ya se fue."""
    user = await db.scalar(select(User).where(User.firebase_uid == firebase_user["uid"]))
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    return await people_service.people_of(db, user.tenant_id)


@router.delete("/members/{member_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_member(
    member_id: int,
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    user = await db.scalar(select(User).where(User.firebase_uid == firebase_user["uid"]))
    if not user or user.role != UserRole.admin:
        raise HTTPException(status_code=403, detail="Sólo un administrador puede eliminar miembros.")
    if user.id == member_id:
        raise HTTPException(status_code=400, detail="No podés eliminarte a vos mismo. Para irte del hogar, tocá «Salir».")
    target = await db.scalar(
        select(User).where(User.id == member_id, User.tenant_id == user.tenant_id)
    )
    if not target:
        raise HTTPException(status_code=404, detail="Miembro no encontrado")
    await _move_to_new_solo_tenant(target, db)
    await db.commit()


@router.post("/me/leave-household", status_code=status.HTTP_204_NO_CONTENT)
async def leave_household(
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    user = await db.scalar(
        select(User).where(User.firebase_uid == firebase_user["uid"])
    )
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    await account_closure.hand_over_ownership(db, user)
    await _move_to_new_solo_tenant(user, db)
    await db.commit()


# ── Pausar y eliminar la cuenta (services/account_closure.py) ────────────────
# Las tres van sin `get_actor` a propósito: una cuenta en pausa tiene que poder
# reactivarse y eliminarse, y `get_actor` le da 423.

async def _me_with_tenant(firebase_user: dict, db: AsyncSession) -> User:
    user = await db.scalar(
        select(User).options(selectinload(User.tenant)).where(User.firebase_uid == firebase_user["uid"])
    )
    if not user:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    return user


@router.post("/me/pause", response_model=UserOut)
async def pause_account(
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    user = await _me_with_tenant(firebase_user, db)
    await account_closure.pause(db, user)
    await db.commit()
    return await _me_with_tenant(firebase_user, db)


@router.post("/me/unpause", response_model=UserOut)
async def unpause_account(
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    user = await _me_with_tenant(firebase_user, db)
    await account_closure.unpause(db, user)
    await db.commit()
    return await _me_with_tenant(firebase_user, db)


class DeleteAccountBody(BaseModel):
    confirm: str
    # "space": sólo el espacio en el que se está (el login sigue con los demás).
    # "all": todos los espacios y el login de Google.
    scope: Literal["space", "all"] = "space"


@router.post("/me/delete", status_code=status.HTTP_204_NO_CONTENT)
async def delete_account(
    body: DeleteAccountBody,
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Irreversible. Pide escribir «eliminar»: un toque de más no puede hacerlo."""
    if body.confirm.strip().lower() != account_closure.DELETE_CONFIRMATION:
        raise HTTPException(status_code=400, detail="Escribí «eliminar» para confirmar.")
    user = await _me_with_tenant(firebase_user, db)
    if body.scope == "all":
        uid = await account_closure.delete_everything(db, user)
    else:
        uid = await account_closure.delete_account(db, user)
    await db.commit()
    if uid:
        await account_closure.delete_firebase_user(uid)


class MemberRoleBody(BaseModel):
    role: Literal["member", "employee"]


@router.patch("/members/{member_id}/role", response_model=UserOut, dependencies=[Depends(deny_employee)])
async def set_member_role(
    member_id: int,
    body: MemberRoleBody,
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Socio o empleado, en un negocio. Lo cambia sólo el dueño (admin), nunca
    sobre sí mismo ni sobre otro admin."""
    user = await db.scalar(
        select(User).options(selectinload(User.tenant)).where(User.firebase_uid == firebase_user["uid"])
    )
    if not user or user.role != UserRole.admin:
        raise HTTPException(status_code=403, detail="Sólo el dueño puede cambiar roles")
    if user.tenant.kind != TENANT_KIND_BUSINESS:
        raise HTTPException(status_code=400, detail="Los empleados son sólo para negocios")
    if member_id == user.id:
        raise HTTPException(status_code=400, detail="No podés cambiar tu propio rol")
    target = await db.scalar(
        select(User).options(selectinload(User.tenant))
        .where(User.id == member_id, User.tenant_id == user.tenant_id)
    )
    if not target:
        raise HTTPException(status_code=404, detail="Miembro no encontrado")
    if target.role == UserRole.admin:
        raise HTTPException(status_code=400, detail="No se le cambia el rol al dueño")
    target.role = UserRole(body.role)
    await db.commit()
    return await db.scalar(select(User).options(selectinload(User.tenant)).where(User.id == target.id))


# ── Auto-login de los links del bot de WhatsApp ──────────────────────────────
# El link del bot lleva un token de un solo uso (ver services/auth_links.py);
# canjearlo devuelve un custom token de Firebase y la página abre sesión con
# signInWithCustomToken — sin Google, sin popup, sin redirect, que es lo único
# que funciona dentro del navegador interno de WhatsApp. El 401 es el mismo
# para inválido, usado y vencido: un código por causa sería un oráculo.

@router.post("/wa-link")
async def redeem_wa_link(
    payload: dict,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    from firebase_admin import auth as firebase_auth

    from app.services import auth_links
    from app.services.rate_limit import enforce

    enforce(request, "wa_link", limit=10, window_seconds=60)

    user_id = await auth_links.redeem_token(db, str(payload.get("token") or ""))
    if user_id is None:
        raise HTTPException(status_code=401, detail="Link inválido o vencido")
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=401, detail="Link inválido o vencido")
    await db.commit()  # el used_at queda marcado aunque Firebase falle después

    custom_token = firebase_auth.create_custom_token(user.firebase_uid)
    return {"custom_token": custom_token.decode() if isinstance(custom_token, bytes) else custom_token}


# ── Alta desde el bot de WhatsApp ────────────────────────────────────────────
# Quien le escribe al bot sin cuenta recibe un link con un token (ver
# services/wa_signup.py). La app lo canjea apenas hay sesión y cuenta: el
# número queda vinculado (el link llegó a ese número, así que lo prueba) y lo
# que había mandado se procesa como si llegara ahora, con las respuestas en el
# chat. Eso corre en segundo plano: el alta no espera a Evolution.

async def _replay_signup(user_id: int, phone: str, texts: list[str], skipped: int) -> None:
    from app.core.database import AsyncSessionLocal
    from app.services import wa_bot
    from app.services.whatsapp import send_wa_msg

    try:
        await send_wa_msg(phone, wa_bot.MSG_SIGNUP_REPLAY if texts else wa_bot.MSG_SIGNUP_LINKED)
        if skipped:
            await send_wa_msg(phone, wa_bot.MSG_SIGNUP_SKIPPED_BUSINESS)
        digits = phone.lstrip("+")
        for text in texts:
            async with AsyncSessionLocal() as db:
                user = await db.get(User, user_id)
                if user is None:
                    return
                await wa_bot.handle_and_send(
                    db, user, wa_bot.InboundMessage(phone=digits, wa_id=None, kind="text", text=text),
                )
    except Exception:
        logger.exception("Alta desde WhatsApp: no se pudo procesar lo guardado del usuario %s", user_id)


@router.post("/wa-signup/claim")
async def claim_wa_signup(
    payload: dict,
    background: BackgroundTasks,
    firebase_user: dict = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    from app.services import wa_signup

    user = await db.scalar(select(User).where(User.firebase_uid == firebase_user["uid"]))
    if user is None:
        raise HTTPException(status_code=404, detail="Primero creá tu cuenta")
    texts, skipped = await wa_signup.claim(db, user, str(payload.get("token") or ""))
    phone = user.whatsapp_phone
    await db.commit()
    background.add_task(_replay_signup, user.id, phone, texts, skipped)
    return {"linked": True, "pending": len(texts), "skipped": skipped}
