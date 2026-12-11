"""compras desde una lista

Revision ID: d0e1f2a3b4c6
Revises: c9d0e1f2a3b5
Create Date: 2026-12-11
"""
from alembic import op

revision = "d0e1f2a3b4c6"
down_revision = "c9d0e1f2a3b5"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS purchases (
            id SERIAL PRIMARY KEY,
            tenant_id INTEGER NOT NULL REFERENCES tenants(id),
            list_id INTEGER REFERENCES purchase_lists(id) ON DELETE SET NULL,
            list_name VARCHAR(120) NOT NULL,
            status VARCHAR(8) NOT NULL DEFAULT 'open',
            purchase_date DATE NOT NULL,
            user_id INTEGER REFERENCES users(id),
            expense_entry_id INTEGER REFERENCES expense_entries(id) ON DELETE SET NULL,
            created_at TIMESTAMP NOT NULL DEFAULT now(),
            finished_at TIMESTAMP,
            invoice_type VARCHAR(12),
            invoice_number VARCHAR(30),
            CONSTRAINT ck_purchases_status CHECK (status IN ('open', 'done'))
        )
    """)
    op.execute("ALTER TABLE purchases ADD COLUMN IF NOT EXISTS invoice_type VARCHAR(12)")
    op.execute("ALTER TABLE purchases ADD COLUMN IF NOT EXISTS invoice_number VARCHAR(30)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_purchases_tenant_id ON purchases (tenant_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_purchases_list_id ON purchases (list_id)")
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS uq_purchases_open_list ON purchases (list_id) WHERE status = 'open'")
    op.execute("""
        CREATE TABLE IF NOT EXISTS purchase_lines (
            id SERIAL PRIMARY KEY,
            tenant_id INTEGER NOT NULL REFERENCES tenants(id),
            purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
            position INTEGER NOT NULL DEFAULT 0,
            kind VARCHAR(8) NOT NULL DEFAULT 'item',
            product_id INTEGER REFERENCES products(id) ON DELETE CASCADE,
            description VARCHAR(120),
            qty NUMERIC(12, 3),
            unit_cost NUMERIC(14, 2),
            amount NUMERIC(14, 2),
            add_to_stock BOOLEAN NOT NULL DEFAULT false,
            CONSTRAINT ck_purchase_lines_kind CHECK (kind IN ('item', 'extra'))
        )
    """)
    op.execute("ALTER TABLE purchase_lines ADD COLUMN IF NOT EXISTS add_to_stock BOOLEAN NOT NULL DEFAULT false")
    op.execute("CREATE INDEX IF NOT EXISTS ix_purchase_lines_tenant_id ON purchase_lines (tenant_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_purchase_lines_purchase_id ON purchase_lines (purchase_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_purchase_lines_product_id ON purchase_lines (product_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS purchase_lines")
    op.execute("DROP TABLE IF EXISTS purchases")
