"""payment_methods: los medios de cobro de cada negocio, con los propios

Revision ID: y7z8a9b0c1d2
Revises: x6y7z8a9b0c1
"""
import sqlalchemy as sa
from alembic import op

revision = "y7z8a9b0c1d2"
down_revision = "x6y7z8a9b0c1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(sa.text("""
        CREATE TABLE IF NOT EXISTS payment_methods (
            id SERIAL PRIMARY KEY,
            tenant_id INTEGER NOT NULL REFERENCES tenants(id),
            key VARCHAR(20) NOT NULL,
            label VARCHAR(40) NOT NULL,
            label_key VARCHAR(40) NOT NULL,
            is_active BOOLEAN NOT NULL DEFAULT true,
            position INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT now(),
            CONSTRAINT uq_payment_methods_tenant_key UNIQUE (tenant_id, key),
            CONSTRAINT uq_payment_methods_tenant_label UNIQUE (tenant_id, label_key)
        )
    """))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_payment_methods_tenant_id ON payment_methods (tenant_id)"))
    # Un medio propio guarda su clave en sale_payments.method: el CHECK con los
    # 6 de siempre ya no alcanza. Lo valida el servicio contra el negocio.
    op.execute(sa.text("ALTER TABLE sale_payments DROP CONSTRAINT IF EXISTS ck_sale_payments_method"))


def downgrade() -> None:
    op.execute(sa.text("DROP TABLE IF EXISTS payment_methods"))
