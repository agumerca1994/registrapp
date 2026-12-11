"""listas de compras

Revision ID: c9d0e1f2a3b5
Revises: b8c9d0e1f2a4
Create Date: 2026-12-11
"""
from alembic import op

revision = "c9d0e1f2a3b5"
down_revision = "b8c9d0e1f2a4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS purchase_lists (
            id SERIAL PRIMARY KEY,
            tenant_id INTEGER NOT NULL REFERENCES tenants(id),
            name VARCHAR(120) NOT NULL,
            name_key VARCHAR(120) NOT NULL,
            is_active BOOLEAN NOT NULL DEFAULT true,
            created_at TIMESTAMP NOT NULL DEFAULT now(),
            CONSTRAINT uq_purchase_lists_tenant_name UNIQUE (tenant_id, name_key)
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_purchase_lists_tenant_id ON purchase_lists (tenant_id)")
    op.execute("""
        CREATE TABLE IF NOT EXISTS purchase_list_items (
            id SERIAL PRIMARY KEY,
            tenant_id INTEGER NOT NULL REFERENCES tenants(id),
            list_id INTEGER NOT NULL REFERENCES purchase_lists(id) ON DELETE CASCADE,
            product_id INTEGER REFERENCES products(id) ON DELETE CASCADE,
            description VARCHAR(120),
            qty NUMERIC(12, 3),
            created_at TIMESTAMP NOT NULL DEFAULT now(),
            CONSTRAINT ck_purchase_items_what CHECK (product_id IS NOT NULL OR description IS NOT NULL),
            CONSTRAINT ck_purchase_items_qty CHECK (qty IS NULL OR qty > 0)
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_purchase_list_items_tenant_id ON purchase_list_items (tenant_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_purchase_list_items_list_id ON purchase_list_items (list_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_purchase_list_items_product_id ON purchase_list_items (product_id)")
    op.execute("""
        CREATE UNIQUE INDEX IF NOT EXISTS uq_purchase_items_list_product
        ON purchase_list_items (list_id, product_id) WHERE product_id IS NOT NULL
    """)
    op.execute("""
        ALTER TABLE products ADD COLUMN IF NOT EXISTS purchase_list_id INTEGER
        REFERENCES purchase_lists(id) ON DELETE SET NULL
    """)


def downgrade() -> None:
    op.execute("ALTER TABLE products DROP COLUMN IF EXISTS purchase_list_id")
    op.execute("DROP TABLE IF EXISTS purchase_list_items")
    op.execute("DROP TABLE IF EXISTS purchase_lists")
