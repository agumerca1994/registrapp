"""La foto de un producto: se guarda, se reemplaza y se borra con la fila.

El celular la achica antes de subirla (unos 600 px, 60-80 KB). Acá sólo se
verifica que sea una imagen de verdad y que no pase el tope: el contenido lo
reconocen sus primeros bytes, nunca el nombre ni el tipo que dice el cliente.
"""
from fastapi import HTTPException
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.business import Product, ProductPhoto

# Holgado para una foto ya achicada; frena a quien sube la original de 4 MB.
MAX_PHOTO_BYTES = 800 * 1024


def image_mime(data: bytes) -> str | None:
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


async def set_photo(db: AsyncSession, product: Product, data: bytes) -> Product:
    if len(data) > MAX_PHOTO_BYTES:
        raise HTTPException(413, "La foto es muy pesada.")
    mime = image_mime(data)
    if mime is None:
        raise HTTPException(422, "Eso no es una foto (JPG, PNG o WebP).")
    photo = await db.get(ProductPhoto, product.id)
    if photo is None:
        db.add(ProductPhoto(product_id=product.id, tenant_id=product.tenant_id, content=data, mime=mime))
    else:
        photo.content, photo.mime = data, mime
    product.photo_rev = (product.photo_rev or 0) + 1
    await db.flush()
    return product


async def delete_photo(db: AsyncSession, product: Product) -> Product:
    await db.execute(delete(ProductPhoto).where(ProductPhoto.product_id == product.id))
    product.photo_rev = None
    await db.flush()
    return product


async def get_photo(db: AsyncSession, tenant_id: int, product_id: int) -> ProductPhoto | None:
    return await db.scalar(select(ProductPhoto).where(
        ProductPhoto.product_id == product_id, ProductPhoto.tenant_id == tenant_id))


async def delete_tenant_photos(db: AsyncSession, tenant_id: int) -> None:
    """Para la eliminación de la última cuenta de un negocio: una foto no se
    puede seudonimizar como un texto."""
    await db.execute(delete(ProductPhoto).where(ProductPhoto.tenant_id == tenant_id))
    await db.execute(update(Product).where(Product.tenant_id == tenant_id).values(photo_rev=None))
