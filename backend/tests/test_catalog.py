"""El catálogo de una lista: link público, sólo lo que se vende, y el link como única llave."""
from decimal import Decimal as D

import pytest
from fastapi import HTTPException

from app.models.business import ProductPhoto
from app.models.tenant import Tenant
from app.services.business import catalog, price_lists as pl_svc, products


async def _business(db, kind="business"):
    db.add(Tenant(id=1, name="La Esquina", kind=kind))
    await db.flush()


async def test_catalog_shows_the_list_prices_and_hides_what_it_cannot_sell(db):
    await _business(db)
    coca = await products.create_product(db, 1, name="Coca", kind="reventa", cost=D(1000))
    tarta = await products.create_product(db, 1, name="Tarta", price=D(9000))
    await products.create_product(db, 1, name="Flan")  # sin precio: no se muestra
    viejo = await products.create_product(db, 1, name="Viejo", cost=D(10))
    viejo.is_active = False
    mayorista = await pl_svc.create_list(db, 1, name="Mayorista", markup_pct=D(50))
    await pl_svc.set_item(db, mayorista, tarta, price=None, excluded=True)

    await catalog.share(db, mayorista, phone=None, default_phone="3834 37-3344")
    assert mayorista.catalog_token and mayorista.catalog_phone == "+5493834373344"
    data = await catalog.public_catalog(db, mayorista.catalog_token)
    assert data["business"] == "La Esquina" and "list" not in data
    assert [(p["name"], p["price"]) for p in data["products"]] == [("Coca", D("1500.00"))]
    assert "cost" not in data["products"][0]
    assert coca.id == data["products"][0]["id"]


async def test_new_link_kills_the_old_one_and_unshare_removes_it(db):
    await _business(db)
    await products.create_product(db, 1, name="Coca", kind="reventa", cost=D(1000))
    general = await pl_svc.create_list(db, 1, name="General")
    await catalog.share(db, general, phone="+5493511234567", default_phone=None)
    old = general.catalog_token
    await catalog.share(db, general, phone=None, default_phone="+5490000000000", regenerate=True)
    assert general.catalog_token != old and general.catalog_phone == "+5493511234567"
    with pytest.raises(HTTPException) as e:
        await catalog.public_catalog(db, old)
    assert e.value.status_code == 404
    token = general.catalog_token
    await catalog.unshare(db, general)
    with pytest.raises(HTTPException):
        await catalog.public_catalog(db, token)


async def test_photo_only_for_products_in_the_catalog(db):
    await _business(db)
    coca = await products.create_product(db, 1, name="Coca", kind="reventa", cost=D(1000))
    flan = await products.create_product(db, 1, name="Flan")
    for p in (coca, flan):
        db.add(ProductPhoto(product_id=p.id, tenant_id=1, content=b"\xff\xd8\xff", mime="image/jpeg"))
    general = await pl_svc.create_list(db, 1, name="General")
    await catalog.share(db, general, phone=None, default_phone=None)
    assert (await catalog.public_photo(db, general.catalog_token, coca.id)).mime == "image/jpeg"
    with pytest.raises(HTTPException):
        await catalog.public_photo(db, general.catalog_token, flan.id)  # sin precio, no está


async def test_bad_phone_and_archived_list(db):
    await _business(db)
    general = await pl_svc.create_list(db, 1, name="General")
    with pytest.raises(HTTPException):
        await catalog.share(db, general, phone="12", default_phone=None)
    other = await pl_svc.create_list(db, 1, name="Otra")
    other.is_active = False
    with pytest.raises(HTTPException):
        await catalog.share(db, other, phone=None, default_phone=None)
