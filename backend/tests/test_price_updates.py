"""Precio propio de un elaborado, actualización masiva, historial y el costo que trae una compra."""
from decimal import Decimal as D

import pytest
from fastapi import HTTPException

from app.services.business import price_lists as pl_svc, price_updates as svc, products, stock
from app.services.clock import ar_today


async def test_made_product_with_own_price_ignores_list_rule(db):
    torta = await products.create_product(db, 1, name="Torta", kind="elaborado", price=D(9000))
    coca = await products.create_product(db, 1, name="Coca", kind="reventa", cost=D(1000), price=D(5))
    assert (torta.pricing, coca.pricing) == ("precio", "costo")  # lo de reventa va siempre por costo
    mayorista = await pl_svc.create_list(db, 1, name="Mayorista", markup_pct=D(50), is_default=True)
    assert await pl_svc.prices_for(db, 1, [torta, coca], mayorista) == {torta.id: D(9000), coca.id: D("1500.00")}
    # Un precio fijo de la lista le gana al precio propio.
    await pl_svc.set_item(db, mayorista, torta, price=D(8000), excluded=False)
    assert (await pl_svc.prices_for(db, 1, [torta], mayorista))[torta.id] == D(8000)
    item = (await pl_svc.items_of(db, mayorista))[torta.id]
    assert pl_svc.price_source(torta, item) == "fijo"
    assert pl_svc.price_source(torta, None) == "producto"
    # Pasarlo a costo vuelve a la regla.
    await products.update_product(db, torta, 1, {"pricing": "costo", "cost": D(4000)})
    await pl_svc.set_item(db, mayorista, torta, price=None, excluded=False)
    assert (await pl_svc.prices_for(db, 1, [torta], mayorista))[torta.id] == D("6000.00")


async def test_bulk_update_preview_apply_and_undo(db):
    coca = await products.create_product(db, 1, name="Coca", kind="reventa", cost=D(1000))
    agua = await products.create_product(db, 1, name="Agua", kind="reventa")  # sin costo
    torta = await products.create_product(db, 1, name="Torta", kind="elaborado", price=D(9000))
    await pl_svc.create_list(db, 1, name="Minorista", markup_pct=D(60), rounding=50, is_default=True)

    rows = {r["name"]: r for r in await svc.preview(db, 1, scope="todos", mode="pct", value=D(10), rounding=100)}
    assert (rows["Coca"]["field"], rows["Coca"]["new"]) == ("costo", D("1100.00"))
    assert (rows["Coca"]["sale_old"], rows["Coca"]["sale_new"]) == (D("1600.00"), D("1800.00"))
    assert rows["Agua"]["skip"] == "sin costo"
    assert (rows["Torta"]["field"], rows["Torta"]["new"]) == ("precio", D("9900.00"))  # el redondeo, sólo en precios

    only_resale = await svc.preview(db, 1, scope="reventa", mode="monto", value=D(-50))
    assert [r["name"] for r in only_resale] == ["Agua", "Coca"]

    # Destildar la torta: sólo cambia la coca.
    update = await svc.apply(db, 1, None, scope="todos", mode="pct", value=D(10), product_ids=[coca.id])
    assert update.count == 1 and coca.cost == D("1100.00") and torta.price == D(9000)
    changes = await svc.history(db, 1, coca)
    assert [(c.source, c.old_value, c.new_value) for c in changes][0] == ("masivo", D(1000), D("1100.00"))
    assert (await svc.last_update(db, 1)).id == update.id

    # Un producto cambiado después queda como está al deshacer.
    second = await svc.apply(db, 1, None, scope="todos", mode="pct", value=D(10))
    await products.update_product(db, torta, 1, {"price": D(12000)})
    with pytest.raises(HTTPException):
        await svc.undo(db, 1, update.id)  # sólo la última
    assert await svc.undo(db, 1, second.id) == (1, 1)
    assert coca.cost == D("1100.00") and torta.price == D(12000)
    assert await svc.last_update(db, 1) is None


async def test_bulk_update_moves_fixed_list_prices_too(db):
    """Un precio fijo en una lista sube con el producto (si no, en Productos se
    seguía viendo el precio viejo), y deshacer lo vuelve."""
    coca = await products.create_product(db, 1, name="Coca", kind="reventa", cost=D(1000))
    mostrador = await pl_svc.create_list(db, 1, name="Mostrador", markup_pct=D(0), is_default=True)
    await pl_svc.set_item(db, mostrador, coca, price=D(1500), excluded=False)

    (row,) = await svc.preview(db, 1, scope="todos", mode="pct", value=D(10), include_fixed=False)
    assert row["sale_fixed"] is True and row["sale_old"] == row["sale_new"] == D(1500)
    assert row["fixed"][0]["new"] is None

    (row,) = await svc.preview(db, 1, scope="todos", mode="pct", value=D(10), rounding=50)
    assert row["new"] == D("1100.00") and row["sale_new"] == D(1650)
    assert [(f["list_name"], f["old"], f["new"]) for f in row["fixed"]] == [("Mostrador", D(1500), D(1650))]

    update = await svc.apply(db, 1, None, scope="todos", mode="pct", value=D(10), rounding=50)
    assert (await pl_svc.prices_for(db, 1, [coca], mostrador))[coca.id] == D(1650)
    hist = await svc.history(db, 1, coca)
    assert {(c.field, c.list_name) for c in hist} >= {("costo", None), ("lista", "Mostrador")}
    assert await svc.undo(db, 1, update.id) == (1, 0)
    assert coca.cost == D(1000)
    assert (await pl_svc.prices_for(db, 1, [coca], mostrador))[coca.id] == D(1500)


async def test_bulk_update_validations(db):
    await products.create_product(db, 1, name="Coca", kind="reventa", cost=D(100))
    for kwargs in ({"value": D(0)}, {"value": D(-100)}, {"value": D(5), "rounding": 7},
                   {"value": D(5), "scope": "seleccion"}):
        with pytest.raises(HTTPException):
            await svc.preview(db, 1, **{"scope": "todos", "mode": "pct", **kwargs})
    rows = await svc.preview(db, 1, scope="todos", mode="monto", value=D(-500))
    assert rows[0]["skip"] == "quedaría negativo"
    with pytest.raises(HTTPException):
        await svc.apply(db, 1, None, scope="todos", mode="monto", value=D(-500))


async def test_purchase_with_other_cost_is_suggested_not_applied(db):
    coca = await products.create_product(db, 1, name="Coca", kind="reventa", cost=D(1000))
    await stock.record_movement(db, tenant_id=1, user_id=1, product_id=coca.id, kind="compra", qty=D(12),
                                movement_date=ar_today(), unit_cost=D(1150))
    found = await svc.suggestions(db, 1)
    assert [(s["name"], s["cost"], s["purchase_cost"]) for s in found] == [("Coca", D(1000), D(1150))]
    assert coca.cost == D(1000)

    # "Dejar así": deja de proponerlo.
    await svc.dismiss_suggestions(db, 1, [coca.id])
    assert await svc.suggestions(db, 1) == []

    # Una compra nueva lo vuelve a proponer, y aceptarlo queda en el historial.
    await stock.record_movement(db, tenant_id=1, user_id=1, product_id=coca.id, kind="compra", qty=D(12),
                                movement_date=ar_today(), unit_cost=D(1200))
    coca.cost_reviewed_at = coca.cost_reviewed_at.replace(year=2000)
    assert await svc.apply_suggestions(db, 1, None, [coca.id]) == 1
    assert coca.cost == D(1200)
    assert (await svc.history(db, 1, coca))[0].source == "compra"
    assert await svc.suggestions(db, 1) == []


async def test_history_records_creation_and_edits(db):
    coca = await products.create_product(db, 1, name="Coca", kind="reventa", cost=D(1000))
    await products.update_product(db, coca, 1, {"cost": D(1000)})  # no cambia: no deja fila
    await products.update_product(db, coca, 1, {"cost": D(1300)})
    changes = await svc.history(db, 1, coca)
    assert [(c.old_value, c.new_value) for c in changes] == [(D(1000), D(1300)), (None, D(1000))]
