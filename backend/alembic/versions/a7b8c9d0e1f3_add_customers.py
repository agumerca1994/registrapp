"""Clientes y cuenta corriente: customers, customer_payments, sales.customer_id y due_date

Revision ID: a7b8c9d0e1f3
Revises: f6a7b8c9d0e2
"""
import sqlalchemy as sa
from alembic import op

revision = "a7b8c9d0e1f3"
down_revision = "f6a7b8c9d0e2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(sa.text("""
        CREATE TABLE IF NOT EXISTS customers (
            id SERIAL PRIMARY KEY,
            tenant_id INTEGER NOT NULL REFERENCES tenants(id),
            name VARCHAR(120) NOT NULL,
            name_key VARCHAR(120) NOT NULL,
            phone VARCHAR(20),
            price_list_id INTEGER REFERENCES price_lists(id) ON DELETE SET NULL,
            notes VARCHAR(255),
            is_active BOOLEAN NOT NULL DEFAULT true,
            created_at TIMESTAMP NOT NULL DEFAULT now(),
            CONSTRAINT uq_customers_tenant_name UNIQUE (tenant_id, name_key)
        )
    """))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_customers_tenant_id ON customers (tenant_id)"))
    op.execute(sa.text("""
        CREATE TABLE IF NOT EXISTS customer_payments (
            id SERIAL PRIMARY KEY,
            tenant_id INTEGER NOT NULL REFERENCES tenants(id),
            customer_id INTEGER NOT NULL REFERENCES customers(id),
            user_id INTEGER REFERENCES users(id),
            pay_date DATE NOT NULL,
            amount NUMERIC(18, 2) NOT NULL,
            method VARCHAR(20) NOT NULL,
            notes VARCHAR(255),
            client_ref VARCHAR(36),
            created_at TIMESTAMP NOT NULL DEFAULT now(),
            CONSTRAINT ck_customer_payments_amount CHECK (amount > 0)
        )
    """))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_customer_payments_customer_id ON customer_payments (customer_id)"))
    op.execute(sa.text(
        "CREATE INDEX IF NOT EXISTS ix_customer_payments_tenant_date ON customer_payments (tenant_id, pay_date)"))
    op.execute(sa.text(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_payments_client_ref ON customer_payments (tenant_id, client_ref) "
        "WHERE client_ref IS NOT NULL"))
    op.execute(sa.text("ALTER TABLE sales ADD COLUMN IF NOT EXISTS customer_id INTEGER REFERENCES customers(id)"))
    op.execute(sa.text("ALTER TABLE sales ADD COLUMN IF NOT EXISTS due_date DATE"))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_sales_customer_id ON sales (customer_id)"))


def downgrade() -> None:
    op.execute(sa.text("DROP INDEX IF EXISTS ix_sales_customer_id"))
    op.execute(sa.text("ALTER TABLE sales DROP COLUMN IF EXISTS due_date"))
    op.execute(sa.text("ALTER TABLE sales DROP COLUMN IF EXISTS customer_id"))
    op.execute(sa.text("DROP TABLE IF EXISTS customer_payments"))
    op.execute(sa.text("DROP TABLE IF EXISTS customers"))
