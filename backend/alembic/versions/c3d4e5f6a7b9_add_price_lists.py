"""Listas de precios: products.sale_price pasa a ser el costo

El precio que tenía cada producto queda como su costo (decisión del usuario,
2026-12-07: todavía no hay negocios que lo usen de verdad). Cada negocio
arranca con una lista "General" predeterminada, con margen 0: hasta que se le
ponga un margen, vende al costo, que es lo mismo que antes.

Revision ID: c3d4e5f6a7b9
Revises: b2c3d4e5f6a8
"""
import sqlalchemy as sa
from alembic import op

revision = "c3d4e5f6a7b9"
down_revision = "b2c3d4e5f6a8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(sa.text("""
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_name = 'products' AND column_name = 'sale_price') THEN
                ALTER TABLE products RENAME COLUMN sale_price TO cost;
            END IF;
        END $$
    """))
    op.execute(sa.text("""
        CREATE TABLE IF NOT EXISTS price_lists (
            id SERIAL PRIMARY KEY,
            tenant_id INTEGER NOT NULL REFERENCES tenants(id),
            name VARCHAR(120) NOT NULL,
            name_key VARCHAR(120) NOT NULL,
            markup_pct NUMERIC(7, 2) NOT NULL DEFAULT 0,
            rounding INTEGER NOT NULL DEFAULT 0,
            is_default BOOLEAN NOT NULL DEFAULT false,
            is_active BOOLEAN NOT NULL DEFAULT true,
            created_at TIMESTAMP NOT NULL DEFAULT now(),
            CONSTRAINT uq_price_lists_tenant_name UNIQUE (tenant_id, name_key)
        )
    """))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_price_lists_tenant_id ON price_lists (tenant_id)"))
    op.execute(sa.text(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_price_lists_tenant_default ON price_lists (tenant_id) WHERE is_default"))
    op.execute(sa.text("""
        CREATE TABLE IF NOT EXISTS price_list_items (
            price_list_id INTEGER NOT NULL REFERENCES price_lists(id) ON DELETE CASCADE,
            product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
            tenant_id INTEGER NOT NULL REFERENCES tenants(id),
            price NUMERIC(18, 2),
            excluded BOOLEAN NOT NULL DEFAULT false,
            PRIMARY KEY (price_list_id, product_id)
        )
    """))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_price_list_items_tenant_id ON price_list_items (tenant_id)"))
    op.execute(sa.text(
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS price_list_id INTEGER REFERENCES price_lists(id) ON DELETE SET NULL"))
    # La "General" de cada negocio que ya existe.
    op.execute(sa.text("""
        INSERT INTO price_lists (tenant_id, name, name_key, is_default)
        SELECT t.id, 'General', 'general', true FROM tenants t
        WHERE t.kind = 'business'
          AND NOT EXISTS (SELECT 1 FROM price_lists pl WHERE pl.tenant_id = t.id)
    """))


def downgrade() -> None:
    op.execute(sa.text("ALTER TABLE sales DROP COLUMN IF EXISTS price_list_id"))
    op.execute(sa.text("DROP TABLE IF EXISTS price_list_items"))
    op.execute(sa.text("DROP TABLE IF EXISTS price_lists"))
    op.execute(sa.text("ALTER TABLE products RENAME COLUMN cost TO sale_price"))
