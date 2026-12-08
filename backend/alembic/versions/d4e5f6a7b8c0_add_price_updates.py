"""Precio de venta propio para los elaborados, actualización masiva e historial

Un elaborado puede ir por costo (las listas le suman su margen) o con un precio
de venta propio. Los elaborados que ya existían pasan a precio propio con lo que
tenían como costo: ese número había sido su precio de venta hasta la migración
anterior (decisión del usuario, 2026-12-07).

Revision ID: d4e5f6a7b8c0
Revises: c3d4e5f6a7b9
"""
import sqlalchemy as sa
from alembic import op

revision = "d4e5f6a7b8c0"
down_revision = "c3d4e5f6a7b9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(sa.text("ALTER TABLE products ADD COLUMN IF NOT EXISTS pricing VARCHAR(6) NOT NULL DEFAULT 'costo'"))
    op.execute(sa.text("ALTER TABLE products ADD COLUMN IF NOT EXISTS price NUMERIC(18, 2)"))
    op.execute(sa.text("ALTER TABLE products ADD COLUMN IF NOT EXISTS cost_reviewed_at TIMESTAMP"))
    op.execute(sa.text("""
        DO $$ BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_products_pricing') THEN
                ALTER TABLE products ADD CONSTRAINT ck_products_pricing CHECK (pricing IN ('costo', 'precio'));
            END IF;
        END $$
    """))
    op.execute(sa.text("""
        UPDATE products SET pricing = 'precio', price = cost, cost = NULL
        WHERE kind = 'elaborado' AND pricing = 'costo' AND cost IS NOT NULL AND price IS NULL
    """))
    op.execute(sa.text("""
        CREATE TABLE IF NOT EXISTS price_updates (
            id SERIAL PRIMARY KEY,
            tenant_id INTEGER NOT NULL REFERENCES tenants(id),
            user_id INTEGER REFERENCES users(id),
            scope VARCHAR(12) NOT NULL,
            mode VARCHAR(6) NOT NULL,
            value NUMERIC(18, 2) NOT NULL,
            count INTEGER NOT NULL DEFAULT 0,
            undone_at TIMESTAMP,
            created_at TIMESTAMP NOT NULL DEFAULT now()
        )
    """))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_price_updates_tenant_id ON price_updates (tenant_id)"))
    op.execute(sa.text("""
        CREATE TABLE IF NOT EXISTS product_price_changes (
            id SERIAL PRIMARY KEY,
            tenant_id INTEGER NOT NULL REFERENCES tenants(id),
            product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
            field VARCHAR(6) NOT NULL,
            old_value NUMERIC(18, 2),
            new_value NUMERIC(18, 2),
            source VARCHAR(8) NOT NULL,
            update_id INTEGER REFERENCES price_updates(id) ON DELETE SET NULL,
            user_id INTEGER REFERENCES users(id),
            created_at TIMESTAMP NOT NULL DEFAULT now()
        )
    """))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_product_price_changes_tenant_id ON product_price_changes (tenant_id)"))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_product_price_changes_update_id ON product_price_changes (update_id)"))
    op.execute(sa.text(
        "CREATE INDEX IF NOT EXISTS ix_product_price_changes_product ON product_price_changes (product_id, created_at)"))


def downgrade() -> None:
    op.execute(sa.text("DROP TABLE IF EXISTS product_price_changes"))
    op.execute(sa.text("DROP TABLE IF EXISTS price_updates"))
    op.execute(sa.text("UPDATE products SET cost = price WHERE pricing = 'precio' AND cost IS NULL"))
    op.execute(sa.text("ALTER TABLE products DROP CONSTRAINT IF EXISTS ck_products_pricing"))
    op.execute(sa.text("ALTER TABLE products DROP COLUMN IF EXISTS cost_reviewed_at"))
    op.execute(sa.text("ALTER TABLE products DROP COLUMN IF EXISTS price"))
    op.execute(sa.text("ALTER TABLE products DROP COLUMN IF EXISTS pricing"))
