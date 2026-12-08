"""Clientes y cuenta corriente: lo que queda a cuenta suma el día que se cobra.

Las reglas de services/business/customers.py: el saldo es lo que quedó a
cuenta menos lo pagado, lo vencido se cancela de lo más viejo, y la plata entra
al ingreso del día (y a la caja) cuando el cliente paga, no cuando compra.
"""
from datetime import date, timedelta
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.models.income import IncomeEntry, IncomeSource
from app.schemas.business import SalePaymentIn
from app.services.business import analytics, customers, sales

DAY = date(2026, 10, 9)
NEXT = DAY + timedelta(days=1)


def pay(**amounts):
    return [SalePaymentIn(method=m, amount=Decimal(a)) for m, a in amounts.items()]


async def ticket(db, day=DAY, customer_id=None, due_date=None, **amounts):
    sale, _ = await sales.create_ticket(
        db, tenant_id=1, user_id=1, sale_date=day, lines=[], payments=pay(**amounts),
        customer_id=customer_id, due_date=due_date,
    )
    return sale


async def income(db, day):
    rows = (await db.scalars(
        select(IncomeEntry.amount).join(IncomeSource, IncomeSource.id == IncomeEntry.source_id)
        .where(IncomeSource.system_key == "sales", IncomeEntry.period_date == day)
    )).all()
    return rows[0] if rows else Decimal(0)


async def test_on_account_counts_the_day_it_is_paid(db):
    juan = await customers.create_customer(db, 1, name="Juan Pérez")
    await ticket(db, efectivo="1000")
    await ticket(db, customer_id=juan.id, a_cuenta="8000")
    # El día de la venta: sólo lo que entró.
    assert await income(db, DAY) == Decimal(1000)
    summary = await sales.day_summary(db, 1, DAY)
    assert summary.on_account == Decimal(8000) and summary.total == Decimal(1000)
    assert {m.method for m in summary.by_method} == {"efectivo"}

    # Paga al otro día: suma ese día, en la caja de ese medio.
    await customers.record_payment(db, juan, user_id=1, amount=Decimal(5000), method="efectivo", pay_date=NEXT)
    assert await income(db, NEXT) == Decimal(5000)
    nxt = await sales.day_summary(db, 1, NEXT)
    assert nxt.collected == Decimal(5000) and nxt.by_method[0].ticketed == Decimal(5000)
    (c,) = await customers.list_customers(db, 1)
    assert c.balance == Decimal(3000)

    # El mes y los días cuentan lo mismo que el libro.
    by_day = {d.day: d.total for d in await analytics.sales_by_day(db, 1, DAY, NEXT + timedelta(days=1))}
    assert by_day == {DAY: Decimal(1000), NEXT: Decimal(5000)}
    days = {d.sale_date: d.total for d in await sales.days_between(db, 1, DAY, NEXT + timedelta(days=1))}
    assert days == {DAY: Decimal(1000), NEXT: Decimal(5000)}


async def test_part_paid_part_on_account(db):
    ana = await customers.create_customer(db, 1, name="Ana")
    sale = await ticket(db, customer_id=ana.id, efectivo="2000", a_cuenta="3000")
    assert sale.total == Decimal(5000)
    assert await income(db, DAY) == Decimal(2000)
    (c,) = await customers.list_customers(db, 1)
    assert c.balance == Decimal(3000)


async def test_on_account_needs_a_customer_and_not_in_the_close(db):
    with pytest.raises(HTTPException) as e:
        await ticket(db, a_cuenta="100")
    assert "elegí el cliente" in e.value.detail
    with pytest.raises(HTTPException):
        await sales.upsert_close(db, tenant_id=1, user_id=1, day=DAY, counted=pay(a_cuenta="100"))
    ana = await customers.create_customer(db, 1, name="Ana")
    with pytest.raises(HTTPException):
        await ticket(db, customer_id=ana.id, due_date=DAY - timedelta(days=1), a_cuenta="100")


async def test_close_already_holds_the_collections(db):
    juan = await customers.create_customer(db, 1, name="Juan")
    await ticket(db, efectivo="1000")
    await customers.record_payment(db, juan, user_id=1, amount=Decimal(500), method="efectivo", pay_date=DAY)
    summary = await sales.day_summary(db, 1, DAY)
    assert summary.by_method[0].ticketed == Decimal(1500)
    await sales.upsert_close(db, tenant_id=1, user_id=1, day=DAY, counted=pay(efectivo="1500"))
    summary = await sales.day_summary(db, 1, DAY)
    assert summary.by_method[0].diff == Decimal(0)
    assert await income(db, DAY) == Decimal(1500)


async def test_overdue_cancels_the_oldest_first(db, monkeypatch):
    monkeypatch.setattr(customers, "business_today", lambda: DAY + timedelta(days=40))
    juan = await customers.create_customer(db, 1, name="Juan")
    await ticket(db, customer_id=juan.id, due_date=DAY + timedelta(days=10), a_cuenta="1000")       # vencida
    await ticket(db, day=NEXT, customer_id=juan.id, due_date=DAY + timedelta(days=60), a_cuenta="2000")
    await customers.record_payment(db, juan, user_id=1, amount=Decimal(600), method="efectivo", pay_date=NEXT)
    (c,) = await customers.list_customers(db, 1)
    assert (c.balance, c.overdue, c.next_due) == (Decimal(2400), Decimal(400), DAY + timedelta(days=10))
    owed, overdue, count = await customers.receivables(db, 1)
    assert (owed, overdue, count) == (Decimal(2400), Decimal(400), 1)

    entries = await customers.account(db, juan)
    assert [(e["kind"], e["balance"]) for e in entries] == [("pago", Decimal(2400)), ("venta", Decimal(3000)), ("venta", Decimal(1000))]


async def test_deleting_a_sale_or_payment_rebuilds(db):
    juan = await customers.create_customer(db, 1, name="Juan")
    sale = await ticket(db, customer_id=juan.id, a_cuenta="1000")
    payment, _ = await customers.record_payment(db, juan, user_id=1, amount=Decimal(1000), method="efectivo", pay_date=NEXT)
    await customers.delete_payment(db, payment, user_id=1)
    assert await income(db, NEXT) == Decimal(0)
    await sales.delete_ticket(db, sale, user_id=1)
    (c,) = await customers.list_customers(db, 1)
    assert c.balance == Decimal(0)


async def test_archive_only_without_balance_and_payment_is_idempotent(db):
    juan = await customers.create_customer(db, 1, name="Juan")
    await ticket(db, customer_id=juan.id, a_cuenta="1000")
    with pytest.raises(HTTPException) as e:
        await customers.update_customer(db, juan, {"is_active": False})
    assert e.value.status_code == 409
    p1, created = await customers.record_payment(db, juan, user_id=1, amount=Decimal(1000), method="efectivo",
                                                 pay_date=DAY, client_ref="r1")
    p2, again = await customers.record_payment(db, juan, user_id=1, amount=Decimal(1000), method="efectivo",
                                               pay_date=DAY, client_ref="r1")
    assert created and not again and p1.id == p2.id
    await customers.update_customer(db, juan, {"is_active": False})
    assert juan.is_active is False
    with pytest.raises(HTTPException):
        await customers.create_customer(db, 1, name="juan")  # el nombre sigue tomado


async def test_due_dates_for_the_calendar(db, monkeypatch):
    monkeypatch.setattr(customers, "business_today", lambda: date(2026, 10, 20))
    juan = await customers.create_customer(db, 1, name="Juan")
    marta = await customers.create_customer(db, 1, name="Marta")
    await ticket(db, customer_id=juan.id, due_date=date(2026, 10, 15), a_cuenta="1000")
    await ticket(db, day=NEXT, customer_id=juan.id, due_date=date(2026, 10, 25), a_cuenta="2000")
    await ticket(db, day=NEXT, customer_id=juan.id, due_date=date(2026, 10, 25), a_cuenta="500")
    await ticket(db, customer_id=marta.id, due_date=date(2026, 11, 2), a_cuenta="700")
    await ticket(db, customer_id=marta.id, a_cuenta="300")  # sin vencimiento: no va al calendario
    # Juan pagó 1200: cancela la del 15 y 200 de la del 25.
    await customers.record_payment(db, juan, user_id=1, amount=Decimal(1200), method="efectivo", pay_date=NEXT)

    october = await customers.due_in_month(db, 1, 2026, 10)
    assert [(r["name"], r["due_date"], r["amount"], r["overdue"]) for r in october] == [
        ("Juan", date(2026, 10, 25), Decimal(2300), False),
    ]
    november = await customers.due_in_month(db, 1, 2026, 11)
    assert [(r["name"], r["amount"]) for r in november] == [("Marta", Decimal(700))]
    assert await customers.due_in_month(db, 1, 2026, 12) == []


async def test_morning_push_for_what_is_due_today(db, monkeypatch):
    from app.models.user import User, UserRole
    from app.services import push
    from app.services.business import due_push

    today = date(2026, 10, 20)
    monkeypatch.setattr(customers, "business_today", lambda: today)
    monkeypatch.setattr(due_push, "business_today", lambda: today)
    sent: list[tuple[list[int], str, str, str]] = []

    async def fake_send(db, user_ids, *, title, body, path="/shared"):
        sent.append((sorted(user_ids), title, body, path))
        return 1
    monkeypatch.setattr(push, "send_to_users", fake_send)

    owner = User(firebase_uid="o", tenant_id=1, email="o@example.com", role=UserRole.admin)
    partner = User(firebase_uid="p", tenant_id=1, email="p@example.com", role=UserRole.member)
    employee = User(firebase_uid="e", tenant_id=1, email="e@example.com", role=UserRole.employee)
    db.add_all([owner, partner, employee])
    await db.flush()
    juan = await customers.create_customer(db, 1, name="Juan")
    marta = await customers.create_customer(db, 1, name="Marta")
    await ticket(db, customer_id=juan.id, due_date=today, a_cuenta="2500")
    await ticket(db, customer_id=marta.id, due_date=today, a_cuenta="700")
    await ticket(db, customer_id=marta.id, due_date=today + timedelta(days=1), a_cuenta="900")  # mañana: no

    assert await due_push.send_due_today(db) == 1
    (users, title, body, path) = sent[0]
    assert users == sorted([owner.id, partner.id])  # el empleado no
    assert title == "Hoy vencen 2 cuentas corrientes"
    assert body == "Te tienen que pagar $3.200: Juan $2.500, Marta $700."
    assert path == "/cuentas"

    # Marta pagó lo de hoy: queda sólo Juan. Pagado todo, no sale nada.
    await customers.record_payment(db, marta, user_id=owner.id, amount=Decimal(700), method="efectivo", pay_date=NEXT)
    sent.clear()
    await due_push.send_due_today(db)
    assert sent[0][1:3] == ("Hoy vence una cuenta corriente", "Juan te tiene que pagar $2.500.")
    await customers.record_payment(db, juan, user_id=owner.id, amount=Decimal(2500), method="efectivo", pay_date=NEXT)
    sent.clear()
    assert await due_push.send_due_today(db) == 0 and sent == []
