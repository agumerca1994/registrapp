from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.access import Actor, get_owner_user, get_staff_user
from app.core.database import get_db
from app.schemas.business import PriceHistoryOut, ProductCreate, ProductOut, ProductSuggestionOut, ProductUpdate
from app.services.business.product_suggestions import product_suggestions
from app.services.business import purchases
from app.services.business import price_lists, price_updates, product_photos, products as products_service

# El catálogo lo ve cualquiera del negocio (hace falta para cargar una venta);
# lo arman y lo cambian el dueño y los socios.
router = APIRouter(prefix="/products", tags=["negocio"])


@router.get("", response_model=list[ProductOut])
async def list_products(
    include_inactive: bool = False,
    actor: Actor = Depends(get_staff_user),
    db: AsyncSession = Depends(get_db),
):
    products = await products_service.list_products(db, actor.user.tenant_id, include_inactive=include_inactive)
    return await price_lists.attach_prices(db, actor.user.tenant_id, products)


@router.get("/suggestions", response_model=list[ProductSuggestionOut])
async def list_suggestions(
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    """Lo vendido anotado a mano que se puede agregar como producto."""
    found = await product_suggestions(db, actor.user.tenant_id)
    return [ProductSuggestionOut(name=name, sale_id=sale_id) for name, sale_id in found]


@router.post("", response_model=ProductOut, status_code=status.HTTP_201_CREATED)
async def create_product(
    body: ProductCreate,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    product = await products_service.create_product(db, actor.user.tenant_id, user_id=actor.user.id,
                                                    **body.model_dump())
    await price_lists.attach_prices(db, product.tenant_id, [product])
    await db.commit()
    return product


@router.patch("/{product_id}", response_model=ProductOut)
async def update_product(
    product_id: int,
    body: ProductUpdate,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    tenant_id = actor.user.tenant_id
    product = await products_service.assert_owns_product(db, tenant_id, product_id)
    updates = body.model_dump(exclude_unset=True)
    if "purchase_list_id" in updates:
        await purchases.set_product_list(db, product, updates.pop("purchase_list_id"))
    await products_service.update_product(db, product, tenant_id, updates, user_id=actor.user.id)
    await price_lists.attach_prices(db, product.tenant_id, [product])
    await db.commit()
    return product


@router.get("/{product_id}/price-history", response_model=PriceHistoryOut)
async def product_price_history(
    product_id: int,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    """Cómo cambió su costo o su precio, y si la última compra trajo otro costo."""
    tenant_id = actor.user.tenant_id
    product = await products_service.assert_owns_product(db, tenant_id, product_id)
    suggestion = await price_updates.suggestions(db, tenant_id, [product.id])
    return PriceHistoryOut(changes=await price_updates.history(db, tenant_id, product),
                           suggestion=suggestion[0] if suggestion else None)


async def _read_photo(file: UploadFile) -> bytes:
    """Con techo y en pedazos: el backend corre con un solo worker, y un upload
    sin límite se lleva puesta la API de todos."""
    buf = bytearray()
    while chunk := await file.read(64 * 1024):
        buf.extend(chunk)
        if len(buf) > product_photos.MAX_PHOTO_BYTES:
            raise HTTPException(413, "La foto es muy pesada.")
    return bytes(buf)


@router.get("/{product_id}/photo")
async def get_product_photo(
    product_id: int,
    actor: Actor = Depends(get_staff_user),
    db: AsyncSession = Depends(get_db),
):
    photo = await product_photos.get_photo(db, actor.user.tenant_id, product_id)
    if photo is None:
        raise HTTPException(404, "Ese producto no tiene foto.")
    # La URL lleva ?v=<photo_rev>: una foto nueva es otra dirección, así ésta
    # se puede guardar para siempre. Privada: es de un negocio.
    return Response(photo.content, media_type=photo.mime,
                    headers={"Cache-Control": "private, max-age=31536000, immutable"})


@router.put("/{product_id}/photo", response_model=ProductOut)
async def put_product_photo(
    product_id: int,
    file: UploadFile = File(...),
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    product = await products_service.assert_owns_product(db, actor.user.tenant_id, product_id)
    await product_photos.set_photo(db, product, await _read_photo(file))
    await price_lists.attach_prices(db, product.tenant_id, [product])
    await db.commit()
    return product


@router.delete("/{product_id}/photo", response_model=ProductOut)
async def delete_product_photo(
    product_id: int,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    product = await products_service.assert_owns_product(db, actor.user.tenant_id, product_id)
    await product_photos.delete_photo(db, product)
    await price_lists.attach_prices(db, product.tenant_id, [product])
    await db.commit()
    return product
