from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.access import Actor, get_owner_user, get_staff_user
from app.core.database import get_db
from app.schemas.business import (
    CatalogShareIn, PriceListExcludedIn, PriceListIn, PriceListItemIn, PriceListOut, PriceListUpdate, ProductPriceOut,
)
from app.services.business import catalog
from app.services.business import price_lists as service
from app.services.business import products as products_service

# Las listas las ve cualquiera del negocio (la venta deja elegir con cuál
# cobrar); las arman y las cambian el dueño y los socios.
router = APIRouter(prefix="/price-lists", tags=["negocio"])


@router.get("", response_model=list[PriceListOut])
async def list_price_lists(
    include_inactive: bool = False,
    actor: Actor = Depends(get_staff_user),
    db: AsyncSession = Depends(get_db),
):
    lists = await service.list_lists(db, actor.user.tenant_id, include_inactive=include_inactive)
    await db.commit()  # la "General" se crea la primera vez que se piden
    return lists


@router.post("", response_model=PriceListOut, status_code=status.HTTP_201_CREATED)
async def create_price_list(
    body: PriceListIn,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    pl = await service.create_list(db, actor.user.tenant_id, **body.model_dump())
    await db.commit()
    return pl


@router.patch("/{list_id}", response_model=PriceListOut)
async def update_price_list(
    list_id: int,
    body: PriceListUpdate,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    pl = await service.assert_owns_list(db, actor.user.tenant_id, list_id)
    await service.update_list(db, pl, body.model_dump(exclude_unset=True))
    await db.commit()
    return pl


@router.get("/{list_id}/prices", response_model=list[ProductPriceOut])
async def list_prices(
    list_id: int,
    actor: Actor = Depends(get_staff_user),
    db: AsyncSession = Depends(get_db),
):
    """Cada producto activo en esta lista, con su precio y de dónde sale."""
    pl = await service.assert_owns_list(db, actor.user.tenant_id, list_id)
    return await _prices_out(db, pl)


@router.put("/{list_id}/excluded", response_model=list[ProductPriceOut])
async def set_excluded(
    list_id: int,
    body: PriceListExcludedIn,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    """Elige de una vez qué productos quedan afuera de la lista."""
    pl = await service.assert_owns_list(db, actor.user.tenant_id, list_id)
    await service.set_excluded(db, pl, set(body.product_ids))
    out = await _prices_out(db, pl)
    await db.commit()
    return out


async def _prices_out(db: AsyncSession, pl) -> list[ProductPriceOut]:
    tenant_id = pl.tenant_id
    products = await products_service.list_products(db, tenant_id)
    prices = await service.prices_for(db, tenant_id, products, pl)
    items = await service.items_of(db, pl)
    out = []
    for p in products:
        source = service.price_source(p, items.get(p.id))
        out.append(ProductPriceOut(product_id=p.id, price=prices.get(p.id), source=source))
    return out


@router.put("/{list_id}/items/{product_id}", response_model=ProductPriceOut)
async def set_price_list_item(
    list_id: int,
    product_id: int,
    body: PriceListItemIn,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    tenant_id = actor.user.tenant_id
    pl = await service.assert_owns_list(db, tenant_id, list_id)
    product = await products_service.assert_owns_product(db, tenant_id, product_id)
    item = await service.set_item(db, pl, product, price=body.price, excluded=body.excluded)
    price = (await service.prices_for(db, tenant_id, [product], pl)).get(product.id)
    await db.commit()
    source = service.price_source(product, item)
    return ProductPriceOut(product_id=product.id, price=price, source=source)


@router.put("/{list_id}/catalog", response_model=PriceListOut)
async def share_catalog(
    list_id: int,
    body: CatalogShareIn,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    """Comparte la lista como catálogo (o le cambia el link o el WhatsApp de los pedidos)."""
    pl = await service.assert_owns_list(db, actor.user.tenant_id, list_id)
    await catalog.share(db, pl, phone=body.phone, default_phone=actor.user.whatsapp_phone,
                        regenerate=body.regenerate)
    await db.commit()
    return pl


@router.delete("/{list_id}/catalog", response_model=PriceListOut)
async def unshare_catalog(
    list_id: int,
    actor: Actor = Depends(get_owner_user),
    db: AsyncSession = Depends(get_db),
):
    pl = await service.assert_owns_list(db, actor.user.tenant_id, list_id)
    await catalog.unshare(db, pl)
    await db.commit()
    return pl
