"""Listas de compras: armarlas, mover productos entre listas y que lo que ya
está en una lista deje de avisar en Inicio."""
from datetime import date
from decimal import Decimal as D

import pytest
from fastapi import HTTPException

from app.models.tenant import Tenant
from app.services.business import analytics, products, purchases, stock


async def _shop(db):
    db.add(Tenant(id=1, name="Almacén", kind="business"))
    await db.flush()
    coca = await products.create_product(db, 1, name="Coca-Cola", kind="reventa", cost=D(1000), min_stock=D(5))
    await stock.record_count(db, tenant_id=1, user_id=1, product_id=coca.id, counted_qty=D(2),
                             movement_date=date(2026, 12, 11))
    return coca


async def test_a_listed_product_stops_alerting(db):
    coca = await _shop(db)
    summary = await analytics.business_summary(db, 1, 2026, 12)
    assert [a["product_id"] for a in summary.stock_alerts] == [coca.id]
    assert summary.stock_alerts[0]["kind"] == "reventa"

    norte = await purchases.create_list(db, 1, "Distribuidora Norte")
    await purchases.add_item(db, norte, product_id=coca.id, qty=D(12))
    assert coca.purchase_list_id == norte.id  # queda como su lista
    assert (await analytics.business_summary(db, 1, 2026, 12)).stock_alerts == []

    # Sacarlo de la lista lo vuelve a avisar.
    [item] = (await purchases.items_by_list(db, 1))[norte.id]
    await purchases.remove_item(db, item)
    assert len((await analytics.business_summary(db, 1, 2026, 12)).stock_alerts) == 1


async def test_move_or_keep_in_both_lists(db):
    coca = await _shop(db)
    norte = await purchases.create_list(db, 1, "Norte")
    mayorista = await purchases.create_list(db, 1, "Mayorista")
    await purchases.add_item(db, norte, product_id=coca.id, qty=D(12))
    # Sin mover: queda en las dos, y su lista pasa a ser la última.
    await purchases.add_item(db, mayorista, product_id=coca.id, qty=D(6))
    items = await purchases.items_by_list(db, 1)
    assert len(items[norte.id]) == 1 and len(items[mayorista.id]) == 1
    assert coca.purchase_list_id == mayorista.id
    # Moviendo: sale de la otra.
    await purchases.add_item(db, norte, product_id=coca.id, qty=D(24), move=True)
    items = await purchases.items_by_list(db, 1)
    assert mayorista.id not in items and items[norte.id][0].qty == D(24)

    # Sumarlo otra vez a la misma lista cambia la cantidad, no duplica.
    await purchases.add_item(db, norte, product_id=coca.id, qty=D(30))
    assert [i.qty for i in (await purchases.items_by_list(db, 1))[norte.id]] == [D(30)]


async def test_move_an_item_and_change_the_product_list(db):
    coca = await _shop(db)
    norte = await purchases.create_list(db, 1, "Norte")
    mayorista = await purchases.create_list(db, 1, "Mayorista")
    item = await purchases.add_item(db, norte, product_id=coca.id, qty=D(12))
    await purchases.update_item(db, item, {"list_id": mayorista.id})
    assert coca.purchase_list_id == mayorista.id
    assert [i.product_id for i in (await purchases.items_by_list(db, 1))[mayorista.id]] == [coca.id]
    # Cambiar la lista desde el producto muda lo que estaba para comprar.
    await purchases.set_product_list(db, coca, norte.id)
    items = await purchases.items_by_list(db, 1)
    assert mayorista.id not in items and items[norte.id][0].qty == D(12)


async def test_free_items_names_and_delete(db):
    await _shop(db)
    norte = await purchases.create_list(db, 1, "Norte")
    harina = await purchases.add_item(db, norte, description="  harina   000 ", qty=D(2))
    assert harina.description == "harina 000" and harina.product_id is None
    with pytest.raises(HTTPException) as e:
        await purchases.add_item(db, norte, description=" ")
    assert e.value.status_code == 422
    with pytest.raises(HTTPException) as e:
        await purchases.add_item(db, norte, description="Bolsas", qty=D(0))
    assert e.value.status_code == 422
    with pytest.raises(HTTPException) as e:
        await purchases.create_list(db, 1, "norte")
    assert e.value.status_code == 409
    await purchases.delete_list(db, norte)
    assert await purchases.list_lists(db, 1) == [] and await purchases.items_by_list(db, 1) == {}
