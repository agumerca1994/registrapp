"""Los medios de cobro de un negocio: los 6 de siempre, los que agrega el dueño
y los que apaga. Uno apagado no se ofrece, pero una venta con él sigue valiendo."""
from datetime import date
from decimal import Decimal

import pytest
from fastapi import HTTPException

from app.schemas.business import SaleLineIn, SalePaymentIn
from app.services.business import payment_methods as methods
from app.services.business import products, sales

DAY = date(2026, 10, 9)


async def ticket(db, method, amount="1000", lines=None, day=DAY):
    sale, _ = await sales.create_ticket(
        db, tenant_id=1, user_id=1, sale_date=day, lines=lines or [],
        payments=[SalePaymentIn(method=method, amount=Decimal(amount))], client_ref=None,
    )
    return sale


async def test_the_defaults_are_created_once(db):
    first = await methods.list_methods(db, 1)
    assert [m.key for m in first] == ["efectivo", "mercadopago", "debito", "credito", "transferencia", "otro"]
    again = await methods.list_methods(db, 1)
    assert len(again) == 6


async def test_create_a_custom_method_and_charge_with_it(db):
    dni = await methods.create_method(db, 1, "Cuenta DNI")
    assert dni.key.startswith("c") and methods.is_custom(dni)
    assert await methods.resolve(db, 1, "cuenta dni") == dni.key
    sale = await ticket(db, dni.key)
    assert sale.total == Decimal("1000")
    summary = await sales.day_summary(db, 1, DAY)
    assert any(m.method == dni.key for m in summary.by_method)


async def test_a_repeated_name_is_409(db):
    await methods.create_method(db, 1, "Cuenta DNI")
    with pytest.raises(HTTPException) as exc:
        await methods.create_method(db, 1, "cuenta  dni")
    assert exc.value.status_code == 409
    with pytest.raises(HTTPException) as exc:
        await methods.create_method(db, 1, "Efectivo")
    assert exc.value.status_code == 409


async def test_only_custom_methods_are_renamed(db):
    dni = await methods.create_method(db, 1, "Cuenta DNI")
    await methods.update_method(db, dni, 1, {"label": "MODO"})
    assert dni.label == "MODO"
    cash = next(m for m in await methods.list_methods(db, 1) if m.key == "efectivo")
    with pytest.raises(HTTPException) as exc:
        await methods.update_method(db, cash, 1, {"label": "Billetes"})
    assert exc.value.status_code == 422


async def test_the_last_active_method_stays_on(db):
    all_methods = await methods.list_methods(db, 1)
    for m in all_methods[1:]:
        await methods.update_method(db, m, 1, {"is_active": False})
    with pytest.raises(HTTPException) as exc:
        await methods.update_method(db, all_methods[0], 1, {"is_active": False})
    assert exc.value.status_code == 409


async def test_an_inactive_method_is_still_valid(db):
    credit = next(m for m in await methods.list_methods(db, 1) if m.key == "credito")
    await methods.update_method(db, credit, 1, {"is_active": False})
    sale = await ticket(db, "credito")
    assert sale.total == Decimal("1000")


async def test_an_unknown_method_is_rejected(db):
    with pytest.raises(HTTPException) as exc:
        await ticket(db, "bitcoin")
    assert exc.value.status_code == 422


async def test_methods_are_per_business(db):
    dni = await methods.create_method(db, 1, "Cuenta DNI")
    assert await methods.resolve(db, 2, dni.key) is None


async def test_ranking_orders_by_how_many_sales_took_it(db):
    empanada = await products.create_product(db, 1, name="Empanada", sale_price=Decimal("1000"))
    tarta = await products.create_product(db, 1, name="Tarta", sale_price=Decimal("1000"))
    await products.create_product(db, 1, name="Pizza", sale_price=Decimal("1000"))
    # La tarta suma más unidades, pero la empanada sale en más ventas.
    await ticket(db, "efectivo", lines=[SaleLineIn(product_id=tarta.id, qty=Decimal("10"), unit_price=Decimal("100"))])
    for _ in range(2):
        await ticket(db, "efectivo", lines=[SaleLineIn(product_id=empanada.id, qty=Decimal("1"), unit_price=Decimal("1000"))])
    # Fuera de la ventana no cuenta.
    await ticket(db, "efectivo", day=date(2026, 1, 1),
                 lines=[SaleLineIn(product_id=tarta.id, qty=Decimal("1"), unit_price=Decimal("1000"))])
    ranking = await sales.product_ranking(db, 1, since=date(2026, 9, 1))
    assert ranking == [empanada.id, tarta.id]
