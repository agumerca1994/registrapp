from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.access import Actor, get_owner_user, get_staff_user
from app.core.database import get_db
from app.schemas.business import PaymentMethodCreate, PaymentMethodOut, PaymentMethodUpdate
from app.services.business import payment_methods as methods_service

# Los medios los ve cualquiera del negocio (hacen falta para cobrar); los
# agregan y los prenden o apagan el dueño y los socios, en Configuración.
router = APIRouter(prefix="/payment-methods", tags=["negocio"])


def _out(m) -> PaymentMethodOut:
    return PaymentMethodOut(id=m.id, key=m.key, label=m.label, is_active=m.is_active,
                            is_default=not methods_service.is_custom(m))


@router.get("", response_model=list[PaymentMethodOut])
async def list_methods(
    actor: Actor = Depends(get_staff_user),
    db: AsyncSession = Depends(get_db),
):
    methods = await methods_service.list_methods(db, actor.user.tenant_id)
    # La primera vez crea los de siempre: se guardan aunque sea un GET.
    await db.commit()
    return [_out(m) for m in methods]


@router.post("", response_model=PaymentMethodOut, status_code=status.HTTP_201_CREATED)
async def create_method(
    body: PaymentMethodCreate,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    method = await methods_service.create_method(db, actor.user.tenant_id, body.label)
    await db.commit()
    return _out(method)


@router.patch("/{method_id}", response_model=PaymentMethodOut)
async def update_method(
    method_id: int,
    body: PaymentMethodUpdate,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    tenant_id = actor.user.tenant_id
    method = await methods_service.assert_owns_method(db, tenant_id, method_id)
    await methods_service.update_method(db, method, tenant_id, body.model_dump(exclude_unset=True))
    await db.commit()
    return _out(method)
