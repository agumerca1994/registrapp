from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.schemas.business import CatalogOut
from app.services import rate_limit
from app.services.business import catalog

# Público a propósito: lo abre un cliente del negocio, sin cuenta. La llave es
# el token del link (ver services/business/catalog.py). Con límite por IP, para
# que no se pueda barrer tokens.
router = APIRouter(prefix="/catalog", tags=["negocio"])


@router.get("/{token}", response_model=CatalogOut)
async def get_catalog(token: str, request: Request, db: AsyncSession = Depends(get_db)):
    rate_limit.enforce(request, "catalog", 120, 60)
    return await catalog.public_catalog(db, token)


@router.get("/{token}/photos/{product_id}")
async def get_catalog_photo(token: str, product_id: int, request: Request, db: AsyncSession = Depends(get_db)):
    rate_limit.enforce(request, "catalog-photo", 600, 60)
    photo = await catalog.public_photo(db, token, product_id)
    # La URL lleva ?v=<photo_rev>: una foto nueva es otra dirección. Corta igual,
    # para que apagar el catálogo no deje la foto guardada en cachés por un año.
    return Response(photo.content, media_type=photo.mime, headers={"Cache-Control": "public, max-age=86400"})
