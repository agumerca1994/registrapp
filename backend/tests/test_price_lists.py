"""Listas de precios: costo + margen, redondeado hacia arriba; excepciones por producto."""
from decimal import Decimal as D

import pytest
from fastapi import HTTPException

from app.services.business import price_lists as pl_svc, products, sales
from app.schemas.business import SaleLineIn, SalePaymentIn


def test_compute_price_rounds_up_to_the_multiple():
    assert pl_svc.compute_price(D(1000), D(60), 0) == D("1600.00")
    assert pl_svc.compute_price(D(1015), D(60), 50) == D("1650.00")  # 1624 → 1650
    assert pl_svc.compute_price(D(1000), D(60), 100) == D("1600.00")  # justo, no sube
    assert pl_svc.compute_price(D("333.33"), D(0), 0) == D("333.33")
    assert pl_svc.compute_price(None, D(60), 50) is None


async def test_no_lists_until_one_is_created(db):
    coca = await products.create_product(db, 1, name="Coca", kind="reventa", cost=D(1000))
    assert await pl_svc.list_lists(db, 1) == []
    await pl_svc.attach_prices(db, 1, [coca])
    assert coca.sale_price is None  # el costo no es un precio de venta
    # La primera queda como predeterminada aunque no se diga.
    mostrador = await pl_svc.create_list(db, 1, name="Mostrador", markup_pct=D(50))
    assert mostrador.is_default
    await pl_svc.attach_prices(db, 1, [coca])
    assert coca.sale_price == D("1500.00")
    # Siendo la única, se puede archivar; al restaurarla vuelve a ser la predeterminada.
    await pl_svc.update_list(db, mostrador, {"is_active": False})
    assert await pl_svc.get_default(db, 1) is None
    await pl_svc.update_list(db, mostrador, {"is_active": True})
    assert mostrador.is_default


async def test_lists_overrides_and_exclusions(db):
    empanada = await products.create_product(db, 1, name="Empanada", cost=D(1000))
    tarta = await products.create_product(db, 1, name="Tarta", cost=D(5000))
    flan = await products.create_product(db, 1, name="Flan")  # sin costo
    minorista = await pl_svc.create_list(db, 1, name="Minorista", markup_pct=D(60), rounding=50, is_default=True)
    mayorista = await pl_svc.create_list(db, 1, name="Mayorista", markup_pct=D(30))
    await pl_svc.set_item(db, mayorista, tarta, price=D(6000), excluded=False)
    await pl_svc.set_item(db, mayorista, flan, price=None, excluded=True)

    by_min = await pl_svc.prices_for(db, 1, [empanada, tarta, flan], minorista)
    assert by_min == {empanada.id: D("1600.00"), tarta.id: D("8000.00"), flan.id: None}
    by_may = await pl_svc.prices_for(db, 1, [empanada, tarta, flan], mayorista)
    assert by_may == {empanada.id: D("1300.00"), tarta.id: D(6000)}

    # Volver a la regla borra la excepción.
    await pl_svc.set_item(db, mayorista, tarta, price=None, excluded=False)
    assert (await pl_svc.prices_for(db, 1, [tarta], mayorista))[tarta.id] == D("6500.00")

    # Una sola predeterminada, y la predeterminada no se archiva.
    assert minorista.is_default and not mayorista.is_default
    with pytest.raises(HTTPException) as e:
        await pl_svc.update_list(db, minorista, {"is_active": False})
    assert e.value.status_code == 409
    await pl_svc.update_list(db, mayorista, {"is_default": True})
    await db.refresh(minorista)
    assert mayorista.is_default and not minorista.is_default


async def test_choose_which_products_stay_out(db):
    empanada = await products.create_product(db, 1, name="Empanada", cost=D(1000))
    tarta = await products.create_product(db, 1, name="Tarta", cost=D(5000))
    flan = await products.create_product(db, 1, name="Flan", cost=D(800))
    mayorista = await pl_svc.create_list(db, 1, name="Mayorista", markup_pct=D(30))
    await pl_svc.set_item(db, mayorista, tarta, price=D(6000), excluded=False)

    # Afuera la tarta (con su precio fijo) y el flan.
    await pl_svc.set_excluded(db, mayorista, {tarta.id, flan.id})
    prices = await pl_svc.prices_for(db, 1, [empanada, tarta, flan], mayorista)
    assert prices == {empanada.id: D("1300.00")}
    items = await pl_svc.items_of(db, mayorista)
    assert pl_svc.price_source(tarta, items[tarta.id]) == "afuera"

    # Vuelven los dos: la tarta con su precio fijo, el flan con la regla.
    await pl_svc.set_excluded(db, mayorista, set())
    prices = await pl_svc.prices_for(db, 1, [empanada, tarta, flan], mayorista)
    assert prices == {empanada.id: D("1300.00"), tarta.id: D(6000), flan.id: D("1040.00")}
    assert set((await pl_svc.items_of(db, mayorista)).keys()) == {tarta.id}

    # Un producto de otro negocio no se puede sacar.
    with pytest.raises(HTTPException) as e:
        await pl_svc.set_excluded(db, mayorista, {99999})
    assert e.value.status_code == 404


async def test_repeated_name_and_bad_rounding(db):
    await pl_svc.create_list(db, 1, name="Mayorista")
    with pytest.raises(HTTPException) as e:
        await pl_svc.create_list(db, 1, name="mayorista")
    assert e.value.status_code == 409
    with pytest.raises(HTTPException) as e:
        await pl_svc.create_list(db, 1, name="Rara", rounding=7)
    assert e.value.status_code == 422


async def test_sale_keeps_its_list(db):
    empanada = await products.create_product(db, 1, name="Empanada", cost=D(1000))
    mayorista = await pl_svc.create_list(db, 1, name="Mayorista", markup_pct=D(30))
    sale, _ = await sales.create_ticket(
        db, tenant_id=1, user_id=1, sale_date=__import__("datetime").date(2026, 12, 7),
        lines=[SaleLineIn(product_id=empanada.id, qty=D(2), unit_price=D(1300))],
        payments=[SalePaymentIn(method="efectivo", amount=D(2600))], price_list_id=mayorista.id,
    )
    assert sale.price_list_id == mayorista.id
    # Sin decir, la predeterminada.
    sale2, _ = await sales.create_ticket(
        db, tenant_id=1, user_id=1, sale_date=__import__("datetime").date(2026, 12, 7),
        lines=[SaleLineIn(product_id=empanada.id, qty=D(1), unit_price=D(1000))],
        payments=[SalePaymentIn(method="efectivo", amount=D(1000))],
    )
    general = await pl_svc.get_default(db, 1)
    assert sale2.price_list_id == (general.id if general else None)
