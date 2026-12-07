"""El código de barras de un producto: lo que lee el escáner para cargar stock
o vender. Uno por producto, único en el negocio y guardado sin espacios."""
import pytest
from fastapi import HTTPException

from app.services.business import products


async def test_barcode_is_stored_without_spaces(db):
    coca = await products.create_product(db, 1, name="Coca-Cola", kind="reventa", barcode=" 779 0895 000997 ")
    assert coca.barcode == "7790895000997"


async def test_empty_barcode_means_none(db):
    tarta = await products.create_product(db, 1, name="Tarta", barcode="   ")
    assert tarta.barcode is None


async def test_two_products_without_barcode_coexist(db):
    await products.create_product(db, 1, name="Empanada")
    await products.create_product(db, 1, name="Tarta")


async def test_a_barcode_names_one_product(db):
    await products.create_product(db, 1, name="Coca-Cola", kind="reventa", barcode="7790895000997")
    with pytest.raises(HTTPException) as exc:
        await products.create_product(db, 1, name="Sprite", kind="reventa", barcode="7790895000997")
    assert exc.value.status_code == 409
    assert "Coca-Cola" in exc.value.detail


async def test_an_archived_product_keeps_its_barcode(db):
    coca = await products.create_product(db, 1, name="Coca-Cola", kind="reventa", barcode="7790895000997")
    await products.update_product(db, coca, 1, {"is_active": False})
    with pytest.raises(HTTPException) as exc:
        await products.create_product(db, 1, name="Sprite", kind="reventa", barcode="7790895000997")
    assert "archivado" in exc.value.detail


async def test_update_sets_keeps_and_clears_the_barcode(db):
    coca = await products.create_product(db, 1, name="Coca-Cola", kind="reventa")
    await products.update_product(db, coca, 1, {"barcode": "7790895000997"})
    assert coca.barcode == "7790895000997"
    # Guardarlo de nuevo con su propio código no choca consigo mismo.
    await products.update_product(db, coca, 1, {"barcode": "7790895000997", "name": "Coca-Cola 1,5 L"})
    assert coca.barcode == "7790895000997"
    # Un PATCH que no lo menciona no lo toca.
    await products.update_product(db, coca, 1, {"sale_price": None})
    assert coca.barcode == "7790895000997"
    await products.update_product(db, coca, 1, {"barcode": None})
    assert coca.barcode is None


async def test_rejects_a_barcode_too_long(db):
    with pytest.raises(HTTPException) as exc:
        await products.create_product(db, 1, name="Coca-Cola", barcode="1" * 65)
    assert exc.value.status_code == 422
