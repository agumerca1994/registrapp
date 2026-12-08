"""Clientes de un negocio y su cuenta corriente. **Sin commit.**

Fiado, pago a vencimiento y cuenta corriente son lo mismo: plata que un cliente
debe. La única diferencia es si tiene fecha. Así que hay un solo modelo:

- **Lo que debe no se guarda.** Es lo que quedó `a_cuenta` en sus ventas menos
  lo que pagó (`customer_payments`). Guardar un saldo sería otro número que se
  desincroniza con las ventas que se editan o se borran.
- **Una venta a cuenta suma el día que se cobra, no el de la venta**
  (decisión del usuario, 2026-12-08): el stock y "lo más vendido" se mueven el
  día de la venta, pero la plata entra al ingreso del día, y a la caja, cuando
  el cliente paga. `sales.day_total` lo aplica: los tickets sin lo que quedó a
  cuenta, más los cobros del día.
- **Lo vencido se calcula pagando primero lo más viejo** (`_allocate`): un pago
  no dice qué venta cancela, y es lo que cualquiera entiende por "me debe lo
  del 3 de noviembre".
- Un cliente no se borra: se archiva, y sólo si no debe nada.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.business import ACCOUNT_METHOD, SALE_KIND_TICKET, Customer, CustomerPayment, Sale, SalePayment
from app.services.business import payment_methods as methods_service
from app.services.business import price_lists
from app.services.business.common import match_by_name, name_and_key
from app.services.clock import business_today

MAX_PHONE = 20


def _clean_phone(raw: str | None) -> str | None:
    phone = "".join(ch for ch in (raw or "") if ch.isdigit() or ch == "+")
    if not phone:
        return None
    if len(phone) > MAX_PHONE:
        raise HTTPException(status_code=422, detail="Ese teléfono es demasiado largo")
    return phone


async def assert_owns_customer(db: AsyncSession, tenant_id: int, customer_id: int) -> Customer:
    customer = await db.get(Customer, customer_id)
    if customer is None or customer.tenant_id != tenant_id:
        raise HTTPException(status_code=404, detail="Cliente no encontrado")
    return customer


async def _assert_name_free(db: AsyncSession, tenant_id: int, key: str, exclude_id: int | None = None) -> None:
    q = select(Customer.id).where(Customer.tenant_id == tenant_id, Customer.name_key == key)
    if exclude_id is not None:
        q = q.where(Customer.id != exclude_id)
    if await db.scalar(q) is not None:
        raise HTTPException(status_code=409, detail="Ya hay un cliente con ese nombre")


async def _check_list(db: AsyncSession, tenant_id: int, list_id: int | None) -> int | None:
    if list_id is None:
        return None
    pl = await price_lists.assert_owns_list(db, tenant_id, list_id)
    if not pl.is_active:
        raise HTTPException(status_code=409, detail="Esa lista está archivada")
    return pl.id


# ── Saldos ─────────────────────────────────────────────────────────────────────

@dataclass
class _Charge:
    sale_id: int
    customer_id: int
    sale_date: date
    due_date: date | None
    amount: Decimal


async def _charges(db: AsyncSession, tenant_id: int, customer_ids: list[int] | None = None) -> list[_Charge]:
    q = (
        select(Sale.id, Sale.customer_id, Sale.sale_date, Sale.due_date, SalePayment.amount)
        .join(SalePayment, SalePayment.sale_id == Sale.id)
        .where(Sale.tenant_id == tenant_id, Sale.kind == SALE_KIND_TICKET,
               Sale.customer_id.is_not(None), SalePayment.method == ACCOUNT_METHOD)
        .order_by(Sale.sale_date, Sale.id)
    )
    if customer_ids is not None:
        q = q.where(Sale.customer_id.in_(customer_ids))
    return [_Charge(r[0], r[1], r[2], r[3], Decimal(r[4])) for r in (await db.execute(q)).all()]


async def _paid(db: AsyncSession, tenant_id: int, customer_ids: list[int] | None = None) -> dict[int, Decimal]:
    q = (select(CustomerPayment.customer_id, func.sum(CustomerPayment.amount))
         .where(CustomerPayment.tenant_id == tenant_id).group_by(CustomerPayment.customer_id))
    if customer_ids is not None:
        q = q.where(CustomerPayment.customer_id.in_(customer_ids))
    return {cid: Decimal(total) for cid, total in (await db.execute(q)).all()}


def _allocate(charges: list[_Charge], paid: Decimal, today: date) -> tuple[Decimal, Decimal, date | None]:
    """(debe, vencido, próximo vencimiento): los pagos cancelan primero lo más viejo."""
    left = paid
    overdue = Decimal(0)
    next_due: date | None = None
    for c in charges:
        covered = min(left, c.amount)
        left -= covered
        remaining = c.amount - covered
        if remaining <= 0 or c.due_date is None:
            continue
        if c.due_date < today:
            overdue += remaining
        if next_due is None or c.due_date < next_due:
            next_due = c.due_date
    balance = sum((c.amount for c in charges), Decimal(0)) - paid
    return balance, overdue, next_due


def _unpaid(charges: list[_Charge], paid: Decimal) -> list[tuple[_Charge, Decimal]]:
    """Lo que falta de cada venta a cuenta, con los pagos cancelando primero lo más viejo."""
    left = paid
    out = []
    for c in charges:
        covered = min(left, c.amount)
        left -= covered
        if c.amount - covered > 0:
            out.append((c, c.amount - covered))
    return out


async def due_in_month(db: AsyncSession, tenant_id: int, year: int, month: int) -> list[dict]:
    """Los vencimientos del mes que todavía no se cobraron, para el calendario.

    No se guardan como recordatorios: salen de las ventas a cuenta y de los pagos,
    así un cobro los saca solo y cambiar el vencimiento de una venta los mueve."""
    first = date(year, month, 1)
    last = date(year + (month == 12), month % 12 + 1, 1)
    charges = await _charges(db, tenant_id)
    if not any(c.due_date and first <= c.due_date < last for c in charges):
        return []
    by_customer: dict[int, list[_Charge]] = defaultdict(list)
    for ch in charges:
        by_customer[ch.customer_id].append(ch)
    paid = await _paid(db, tenant_id, list(by_customer))
    names = dict((await db.execute(select(Customer.id, Customer.name).where(
        Customer.id.in_(list(by_customer))))).all())
    today = business_today()
    # Un cliente con dos ventas que vencen el mismo día es un solo recordatorio.
    totals: dict[tuple[int, date], Decimal] = defaultdict(Decimal)
    for cid, chs in by_customer.items():
        for ch, left in _unpaid(chs, paid.get(cid, Decimal(0))):
            if ch.due_date and first <= ch.due_date < last:
                totals[(cid, ch.due_date)] += left
    return sorted(
        ({"customer_id": cid, "name": names.get(cid, ""), "due_date": d, "amount": amount, "overdue": d < today}
         for (cid, d), amount in totals.items()),
        key=lambda r: (r["due_date"], r["name"]),
    )


async def attach_balances(db: AsyncSession, tenant_id: int, customers: list[Customer]) -> list[Customer]:
    """Pone `balance`, `overdue` y `next_due` en cada cliente (atributos sin mapear)."""
    if not customers:
        return customers
    ids = [c.id for c in customers]
    by_customer: dict[int, list[_Charge]] = defaultdict(list)
    for ch in await _charges(db, tenant_id, ids):
        by_customer[ch.customer_id].append(ch)
    paid = await _paid(db, tenant_id, ids)
    today = business_today()
    for c in customers:
        c.balance, c.overdue, c.next_due = _allocate(by_customer.get(c.id, []), paid.get(c.id, Decimal(0)), today)
    return customers


async def receivables(db: AsyncSession, tenant_id: int) -> tuple[Decimal, Decimal, int]:
    """Lo que le deben al negocio, cuánto de eso venció y cuántos clientes deben vencido."""
    customers = list((await db.scalars(select(Customer).where(Customer.tenant_id == tenant_id))).all())
    await attach_balances(db, tenant_id, customers)
    owed = sum((c.balance for c in customers if c.balance > 0), Decimal(0))
    overdue = sum((c.overdue for c in customers), Decimal(0))
    return owed, overdue, sum(1 for c in customers if c.overdue > 0)


# ── Clientes ───────────────────────────────────────────────────────────────────

async def list_customers(db: AsyncSession, tenant_id: int, *, include_inactive: bool = False) -> list[Customer]:
    q = select(Customer).where(Customer.tenant_id == tenant_id)
    if not include_inactive:
        q = q.where(Customer.is_active.is_(True))
    rows = list((await db.scalars(q.order_by(Customer.name_key))).all())
    return await attach_balances(db, tenant_id, rows)


async def create_customer(db: AsyncSession, tenant_id: int, *, name: str, phone: str | None = None,
                          price_list_id: int | None = None, notes: str | None = None) -> Customer:
    name, key = name_and_key(name)
    await _assert_name_free(db, tenant_id, key)
    customer = Customer(
        tenant_id=tenant_id, name=name, name_key=key, phone=_clean_phone(phone),
        price_list_id=await _check_list(db, tenant_id, price_list_id),
        notes=(notes or "").strip()[:255] or None,
    )
    db.add(customer)
    await db.flush()
    await attach_balances(db, tenant_id, [customer])
    return customer


async def update_customer(db: AsyncSession, customer: Customer, updates: dict) -> Customer:
    tenant_id = customer.tenant_id
    if "name" in updates:
        name, key = name_and_key(updates["name"])
        await _assert_name_free(db, tenant_id, key, exclude_id=customer.id)
        customer.name, customer.name_key = name, key
    if "phone" in updates:
        customer.phone = _clean_phone(updates["phone"])
    if "price_list_id" in updates:
        customer.price_list_id = await _check_list(db, tenant_id, updates["price_list_id"])
    if "notes" in updates:
        customer.notes = (updates["notes"] or "").strip()[:255] or None
    await attach_balances(db, tenant_id, [customer])
    if updates.get("is_active") is False and customer.is_active and customer.balance != 0:
        raise HTTPException(status_code=409, detail="Todavía tiene saldo en su cuenta: no se puede archivar")
    if "is_active" in updates:
        customer.is_active = bool(updates["is_active"])
    await db.flush()
    return customer


async def resolve_customer(db: AsyncSession, tenant_id: int, term: str) -> list[Customer]:
    """De lo que escribe una persona ("juan") a los clientes activos que pueden ser."""
    return match_by_name(await list_customers(db, tenant_id), term)


# ── Cuenta ─────────────────────────────────────────────────────────────────────

async def account(db: AsyncSession, customer: Customer, limit: int = 100) -> list[dict]:
    """Los renglones de la cuenta, del más nuevo al más viejo, con lo que debía después de cada uno."""
    charges = await _charges(db, customer.tenant_id, [customer.id])
    payments = list((await db.scalars(
        select(CustomerPayment).where(CustomerPayment.customer_id == customer.id)
    )).all())
    rows = [
        {"kind": "venta", "id": c.sale_id, "entry_date": c.sale_date, "amount": c.amount,
         "due_date": c.due_date, "method": None, "sale_id": c.sale_id, "_order": (c.sale_date, 0, c.sale_id)}
        for c in charges
    ] + [
        {"kind": "pago", "id": p.id, "entry_date": p.pay_date, "amount": p.amount, "due_date": None,
         "method": p.method, "sale_id": None, "_order": (p.pay_date, 1, p.id)}
        for p in payments
    ]
    rows.sort(key=lambda r: r["_order"])
    balance = Decimal(0)
    for r in rows:
        balance += r["amount"] if r["kind"] == "venta" else -r["amount"]
        r["balance"] = balance
        del r["_order"]
    return list(reversed(rows))[:limit]


async def record_payment(
    db: AsyncSession, customer: Customer, *, user_id: int, amount: Decimal, method: str,
    pay_date: date | None = None, notes: str | None = None, client_ref: str | None = None,
) -> tuple[CustomerPayment, bool]:
    """Un pago del cliente. Entra en el ingreso del día en que se cobra.
    Con un `client_ref` ya visto devuelve ese pago sin cargar otro."""
    from app.services.business import sales  # import tardío: sales lee customer_payments

    tenant_id = customer.tenant_id
    await sales.lock_tenant(db, tenant_id)
    if client_ref:
        existing = await db.scalar(select(CustomerPayment).where(
            CustomerPayment.tenant_id == tenant_id, CustomerPayment.client_ref == client_ref))
        if existing is not None:
            return existing, False
    if amount <= 0:
        raise HTTPException(status_code=422, detail="El monto tiene que ser mayor a cero")
    names = await methods_service.labels(db, tenant_id)
    if method not in names:
        raise HTTPException(status_code=422, detail=f"Medio de pago desconocido: {method}")
    day = pay_date or business_today()
    payment = CustomerPayment(
        tenant_id=tenant_id, customer_id=customer.id, user_id=user_id, pay_date=day,
        amount=amount, method=method, notes=(notes or "").strip()[:255] or None, client_ref=client_ref,
    )
    db.add(payment)
    await db.flush()
    await sales.rebuild_day(db, tenant_id, day, user_id)
    return payment, True


async def get_payment(db: AsyncSession, tenant_id: int, payment_id: int) -> CustomerPayment:
    payment = await db.get(CustomerPayment, payment_id)
    if payment is None or payment.tenant_id != tenant_id:
        raise HTTPException(status_code=404, detail="Pago no encontrado")
    return payment


async def delete_payment(db: AsyncSession, payment: CustomerPayment, *, user_id: int) -> None:
    from app.services.business import sales

    await sales.lock_tenant(db, payment.tenant_id)
    tenant_id, day = payment.tenant_id, payment.pay_date
    await db.delete(payment)
    await db.flush()
    await sales.rebuild_day(db, tenant_id, day, user_id)
