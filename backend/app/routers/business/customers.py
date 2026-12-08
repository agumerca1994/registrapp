from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.access import Actor, assert_staff_day, get_owner_user, get_staff_user
from app.core.database import get_db
from app.schemas.business import (
    CustomerAccountOut, CustomerCreate, CustomerDueOut, CustomerOut, CustomerPaymentIn, CustomerPaymentOut, CustomerUpdate,
)
from app.services import clock
from app.services.business import customers as service

# Clientes y cuenta corriente. En el mostrador cualquiera del negocio elige o
# crea un cliente, deja una venta a cuenta y cobra lo que debe (un empleado,
# con la ventana de hoy y ayer). Editar y archivar es del dueño y los socios.
router = APIRouter(prefix="/customers", tags=["negocio"])


@router.get("", response_model=list[CustomerOut])
async def list_customers(
    include_inactive: bool = False,
    actor: Actor = Depends(get_staff_user),
    db: AsyncSession = Depends(get_db),
):
    return await service.list_customers(db, actor.user.tenant_id, include_inactive=include_inactive)


@router.get("/due", response_model=list[CustomerDueOut])
async def due_in_month(
    year: int = Query(ge=2000, le=2100),
    month: int = Query(ge=1, le=12),
    actor: Actor = Depends(get_staff_user),
    db: AsyncSession = Depends(get_db),
):
    """Lo que vence ese mes y todavía no se cobró, por cliente y día."""
    return await service.due_in_month(db, actor.user.tenant_id, year, month)


@router.post("", response_model=CustomerOut, status_code=status.HTTP_201_CREATED)
async def create_customer(
    body: CustomerCreate,
    actor: Actor = Depends(get_staff_user),
    db: AsyncSession = Depends(get_db),
):
    customer = await service.create_customer(db, actor.user.tenant_id, **body.model_dump())
    await db.commit()
    return customer


@router.patch("/{customer_id}", response_model=CustomerOut)
async def update_customer(
    customer_id: int,
    body: CustomerUpdate,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    customer = await service.assert_owns_customer(db, actor.user.tenant_id, customer_id)
    await service.update_customer(db, customer, body.model_dump(exclude_unset=True))
    await db.commit()
    return customer


@router.get("/{customer_id}/account", response_model=CustomerAccountOut)
async def customer_account(
    customer_id: int,
    actor: Actor = Depends(get_staff_user),
    db: AsyncSession = Depends(get_db),
):
    customer = await service.assert_owns_customer(db, actor.user.tenant_id, customer_id)
    await service.attach_balances(db, actor.user.tenant_id, [customer])
    return CustomerAccountOut(customer=CustomerOut.model_validate(customer),
                              entries=await service.account(db, customer))


@router.post("/{customer_id}/payments", response_model=CustomerPaymentOut, status_code=status.HTTP_201_CREATED)
async def record_payment(
    customer_id: int,
    body: CustomerPaymentIn,
    actor: Actor = Depends(get_staff_user),
    db: AsyncSession = Depends(get_db),
):
    customer = await service.assert_owns_customer(db, actor.user.tenant_id, customer_id)
    day = body.pay_date or clock.business_today()
    assert_staff_day(actor, day)
    payment, _ = await service.record_payment(
        db, customer, user_id=actor.user.id, amount=body.amount, method=body.method,
        pay_date=day, notes=body.notes, client_ref=body.client_ref,
    )
    await db.commit()
    return payment


@router.delete("/payments/{payment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_payment(
    payment_id: int,
    actor: Actor = Depends(get_staff_user),
    db: AsyncSession = Depends(get_db),
):
    payment = await service.get_payment(db, actor.user.tenant_id, payment_id)
    assert_staff_day(actor, payment.pay_date)
    await service.delete_payment(db, payment, user_id=actor.user.id)
    await db.commit()
