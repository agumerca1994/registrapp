"""El color de un producto: al azar al crearlo y sin repetir dentro del negocio."""
import random

from app.services.business import products


async def test_each_product_gets_a_color_no_other_has(db):
    created = [await products.create_product(db, 1, name=f"Producto {i}") for i in range(len(products.PRODUCT_COLORS) + 6)]
    colors = [p.color for p in created]
    assert all(c and c.startswith("#") and len(c) == 7 for c in colors)
    assert len(set(colors)) == len(colors)


async def test_two_products_of_a_business_differ(db):
    a = await products.create_product(db, 1, name="Empanada")
    b = await products.create_product(db, 1, name="Tarta")
    assert a.color != b.color


def test_pick_color_is_random_and_skips_used():
    used = set(products.PRODUCT_COLORS[:-1])
    assert products.pick_color(used) == products.PRODUCT_COLORS[-1]
    picks = {products.pick_color(set(), random.Random(seed)) for seed in range(20)}
    assert len(picks) > 1
