"""sin lista "General": se borran las que nadie tocó

Revision ID: b8c9d0e1f2a4
Revises: a7b8c9d0e1f3
Create Date: 2026-12-11

La app creaba una "General" al costo y confundía: "ver los precios de venta"
mostraba el mismo número que el costo. Se borra sólo la que es la única lista
del negocio y nadie cambió (sin margen, redondeo, excepciones ni catálogo).
"""
from alembic import op

revision = "b8c9d0e1f2a4"
down_revision = "a7b8c9d0e1f3"
branch_labels = None
depends_on = None

UNTOUCHED = """
    SELECT p.id FROM price_lists p
    WHERE p.name_key = 'general' AND p.markup_pct = 0 AND p.rounding = 0 AND p.catalog_token IS NULL
      AND NOT EXISTS (SELECT 1 FROM price_list_items i WHERE i.price_list_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM product_price_changes c WHERE c.price_list_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM price_lists o WHERE o.tenant_id = p.tenant_id AND o.id <> p.id)
"""


def upgrade() -> None:
    op.execute(f"UPDATE sales SET price_list_id = NULL WHERE price_list_id IN ({UNTOUCHED})")
    op.execute(f"UPDATE customers SET price_list_id = NULL WHERE price_list_id IN ({UNTOUCHED})")
    op.execute(f"DELETE FROM price_lists WHERE id IN ({UNTOUCHED})")


def downgrade() -> None:
    pass  # no se vuelven a crear
