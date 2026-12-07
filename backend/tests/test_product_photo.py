"""La foto de un producto: sólo imágenes de verdad, con tope, y sube la versión."""
import pytest
from fastapi import HTTPException

from app.services.business import product_photos, products

JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 100
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 100
WEBP = b"RIFF\x00\x00\x00\x00WEBPVP8 " + b"\x00" * 100


def test_mime_comes_from_the_bytes():
    assert product_photos.image_mime(JPEG) == "image/jpeg"
    assert product_photos.image_mime(PNG) == "image/png"
    assert product_photos.image_mime(WEBP) == "image/webp"
    assert product_photos.image_mime(b"<svg onload=alert(1)>") is None
    assert product_photos.image_mime(b"%PDF-1.7") is None


async def test_set_replace_and_delete(db):
    p = await products.create_product(db, 1, name="Empanada")
    assert p.photo_rev is None
    await product_photos.set_photo(db, p, JPEG)
    assert p.photo_rev == 1
    await product_photos.set_photo(db, p, PNG)
    assert p.photo_rev == 2
    photo = await product_photos.get_photo(db, 1, p.id)
    assert photo.mime == "image/png" and photo.content == PNG
    # Otro negocio no la ve.
    assert await product_photos.get_photo(db, 2, p.id) is None
    await product_photos.delete_photo(db, p)
    assert p.photo_rev is None
    assert await product_photos.get_photo(db, 1, p.id) is None


async def test_rejects_non_images_and_heavy_files(db):
    p = await products.create_product(db, 1, name="Tarta")
    with pytest.raises(HTTPException) as e:
        await product_photos.set_photo(db, p, b"no es una foto")
    assert e.value.status_code == 422
    with pytest.raises(HTTPException) as e:
        await product_photos.set_photo(db, p, JPEG + b"\x00" * product_photos.MAX_PHOTO_BYTES)
    assert e.value.status_code == 413
    assert p.photo_rev is None


async def test_tenant_photos_go_away(db):
    p = await products.create_product(db, 1, name="Flan")
    await product_photos.set_photo(db, p, JPEG)
    await product_photos.delete_tenant_photos(db, 1)
    await db.refresh(p)
    assert p.photo_rev is None
    assert await product_photos.get_photo(db, 1, p.id) is None
