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


# ── Comprar con una lista ───────────────────────────────────────────────────────

from sqlalchemy import select  # noqa: E402

from app.models.business import Payee, Product, Purchase, PurchaseLine, StockMovement  # noqa: E402
from app.models.expense import ExpenseEntry  # noqa: E402
from app.services.business import purchasing  # noqa: E402
from app.services.business.purchasing import LineIn  # noqa: E402


async def _list_with_coca(db):
    coca = await _shop(db)
    norte = await purchases.create_list(db, 1, "Distribuidora Norte")
    await purchases.add_item(db, norte, product_id=coca.id, qty=D(12))
    await purchases.add_item(db, norte, description="Bolsas", qty=D(2))
    return coca, norte


async def test_start_copies_the_list_with_current_costs_and_resumes(db):
    coca, norte = await _list_with_coca(db)
    p = await purchasing.start(db, norte, user_id=1)
    lines = await purchasing.lines_of(db, p.id)
    assert [(l.product_id, l.description, l.qty, l.unit_cost) for l in lines] == [
        (coca.id, None, D(12), D(1000)), (None, "Bolsas", D(2), None)]
    # Volver a empezar retoma la misma compra: una en curso por lista.
    assert (await purchasing.start(db, norte, user_id=1)).id == p.id
    assert (await purchasing.open_by_list(db, 1)) == {norte.id: p.id}


async def test_finish_moves_stock_costs_expense_payee_and_keeps_the_list(db):
    coca, norte = await _list_with_coca(db)
    p = await purchasing.start(db, norte, user_id=1)
    await purchasing.save_draft(db, p, purchase_date=date(2026, 12, 10), lines=[
        LineIn(product_id=coca.id, qty=D(12), unit_cost=D(1100)),
        LineIn(description="Bolsas", qty=D(2), unit_cost=D(500)),
        LineIn(description="Algo que no había", qty=None, unit_cost=D(100)),  # no se compró
        LineIn(kind="extra", description="IVA 21%", amount=D("2982")),
    ])
    done = await purchasing.finish(db, p, user_id=1, payment_method="transferencia",
                                   new_payee_name="Distribuidora Norte")
    assert done.total == D(12 * 1100 + 2 * 500 + 2982)
    entry = await db.get(ExpenseEntry, done.expense_entry_id)
    assert entry.amount == done.total and entry.expense_date == date(2026, 12, 10)
    assert entry.payment_method == "transferencia" and entry.source == "purchase"
    assert entry.description == "Distribuidora Norte" and "12 Coca-Cola" in entry.notes
    payee = await db.scalar(select(Payee).where(Payee.tenant_id == 1))
    assert payee.name == "Distribuidora Norte" and entry.payee_id == payee.id
    # El stock subió 12, con el costo pagado, atado al gasto.
    assert (await stock.on_hand(db, 1, [coca.id]))[coca.id] == D(14)
    mv = await db.scalar(select(StockMovement).where(StockMovement.expense_entry_id == entry.id))
    assert mv.qty == D(12) and mv.unit_cost == D(1100)
    assert coca.cost == D(1100) and done.updated_costs == 1
    # La compra quedó cerrada; la lista, igual que antes.
    assert p.status == "done" and p.expense_entry_id == entry.id
    assert len((await purchases.items_by_list(db, 1))[norte.id]) == 2
    assert await purchasing.open_by_list(db, 1) == {}
    # Con la lista intacta, otra compra empieza de nuevo.
    assert (await purchasing.start(db, norte, user_id=1)).id != p.id


async def test_finish_can_skip_costs_and_clear_or_delete_the_list(db):
    coca, norte = await _list_with_coca(db)
    p = await purchasing.start(db, norte, user_id=1)
    await purchasing.save_draft(db, p, purchase_date=None, lines=[
        LineIn(product_id=coca.id, qty=D(6), unit_cost=D(900))])
    done = await purchasing.finish(db, p, user_id=1, payment_method="efectivo",
                                   update_costs=False, list_action="clear")
    assert coca.cost == D(1000) and done.updated_costs == 0
    assert norte.id not in await purchases.items_by_list(db, 1)
    assert (await db.get(ExpenseEntry, done.expense_entry_id)).description == "Compra en Distribuidora Norte"

    await purchases.add_item(db, norte, product_id=coca.id, qty=D(1))
    p2 = await purchasing.start(db, norte, user_id=1)
    await purchasing.finish(db, p2, user_id=1, payment_method="efectivo", list_action="delete")
    assert await purchases.list_lists(db, 1) == []
    # Lo comprado queda, con el nombre de la lista que ya no existe.
    assert p2.list_id is None and p2.list_name == "Distribuidora Norte"


async def test_finish_needs_costs_and_something_bought(db):
    coca, norte = await _list_with_coca(db)
    p = await purchasing.start(db, norte, user_id=1)
    # "Bolsas" no tiene costo.
    with pytest.raises(HTTPException) as e:
        await purchasing.finish(db, p, user_id=1, payment_method="efectivo")
    assert e.value.status_code == 422
    await purchasing.save_draft(db, p, purchase_date=None, lines=[LineIn(product_id=coca.id, qty=None, unit_cost=D(1))])
    with pytest.raises(HTTPException):
        await purchasing.finish(db, p, user_id=1, payment_method="efectivo")
    with pytest.raises(HTTPException):
        await purchasing.finish(db, p, user_id=1, payment_method="tarjeta_credito")


async def test_discard_and_deleting_the_list_drop_the_open_purchase(db):
    coca, norte = await _list_with_coca(db)
    p = await purchasing.start(db, norte, user_id=1)
    await purchasing.discard(db, p)
    assert await db.scalar(select(Purchase.id)) is None
    p = await purchasing.start(db, norte, user_id=1)
    await purchases.delete_list(db, norte)
    assert await db.scalar(select(Purchase.id)) is None
    assert await db.scalar(select(PurchaseLine.id)) is None


async def test_free_items_marked_add_to_stock_become_resale_products(db):
    coca, norte = await _list_with_coca(db)
    old = await products.create_product(db, 1, name="Servilletas", kind="reventa", cost=D(50))
    old.is_active = False
    p = await purchasing.start(db, norte, user_id=1)
    await purchasing.save_draft(db, p, purchase_date=None, lines=[
        LineIn(description="Bolsas", qty=D(2), unit_cost=D(500)),  # insumo: no entra al stock
        LineIn(description="Alfajor Jorgito", qty=D(24), unit_cost=D(300), add_to_stock=True),
        LineIn(description="servilletas", qty=D(10), unit_cost=D(60), add_to_stock=True),
        # Marcarlo en un producto que ya existe no cambia nada.
        LineIn(product_id=coca.id, qty=D(1), unit_cost=D(1000), add_to_stock=True),
    ])
    assert [l.add_to_stock for l in await purchasing.lines_of(db, p.id)] == [False, True, True, False]
    done = await purchasing.finish(db, p, user_id=1, payment_method="efectivo")
    assert done.created_products == 1
    alfajor = await db.scalar(select(Product).where(Product.name == "Alfajor Jorgito"))
    assert alfajor.kind == "reventa" and alfajor.unit == "unidad" and alfajor.cost == D(300) and alfajor.track_stock
    # El que ya existía (archivado) vuelve y se usa, con el costo nuevo.
    assert old.is_active and old.cost == D(60)
    levels = await stock.on_hand(db, 1, [alfajor.id, old.id])
    assert levels[alfajor.id] == D(24) and levels[old.id] == D(10)
    assert await db.scalar(select(Product).where(Product.name == "Bolsas")) is None


async def test_the_invoice_is_optional_and_lands_in_the_expense_notes(db):
    coca, norte = await _list_with_coca(db)
    p = await purchasing.start(db, norte, user_id=1)
    await purchasing.save_draft(db, p, purchase_date=None, lines=[LineIn(product_id=coca.id, qty=D(6), unit_cost=D(1000))])
    with pytest.raises(HTTPException):
        await purchasing.finish(db, p, user_id=1, payment_method="efectivo", invoice_type="Z")
    done = await purchasing.finish(db, p, user_id=1, payment_method="efectivo",
                                   invoice_type="A", invoice_number=" 0001-00001234 ")
    assert (p.invoice_type, p.invoice_number) == ("A", "0001-00001234")
    entry = await db.get(ExpenseEntry, done.expense_entry_id)
    assert entry.notes == "Factura A 0001-00001234 · 6 Coca-Cola"
    assert purchasing.invoice_label("Ticket", None) == "Ticket"
    assert purchasing.invoice_label(None, None) is None


async def test_an_existing_payee_with_another_name_renames_the_list(db):
    from app.services.business import payees as payees_service
    coca, norte = await _list_with_coca(db)
    dist = await payees_service.create_payee(db, 1, name="Distribuidora del Norte SA", kind="proveedor")
    p = await purchasing.start(db, norte, user_id=1)
    await purchasing.save_draft(db, p, purchase_date=None, lines=[LineIn(product_id=coca.id, qty=D(6), unit_cost=D(1000))])
    await purchasing.finish(db, p, user_id=1, payment_method="efectivo", payee_id=dist.id)
    assert norte.name == "Distribuidora del Norte SA" and p.list_name == norte.name

    # Un proveedor nuevo con el nombre de la lista no la renombra; si otra lista ya
    # se llama como el proveedor elegido, tampoco.
    otra = await purchases.create_list(db, 1, "Almacén")
    await purchases.add_item(db, otra, product_id=coca.id, qty=D(1), move=False)
    p2 = await purchasing.start(db, otra, user_id=1)
    await purchasing.finish(db, p2, user_id=1, payment_method="efectivo", payee_id=dist.id)
    assert otra.name == "Almacén"
