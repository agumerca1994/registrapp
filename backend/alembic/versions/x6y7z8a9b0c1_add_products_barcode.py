"""products.barcode: el código de barras para cargar stock y vender escaneando

Revision ID: x6y7z8a9b0c1
Revises: w5x6y7z8a9b0
"""
import sqlalchemy as sa
from alembic import op

revision = "x6y7z8a9b0c1"
down_revision = "w5x6y7z8a9b0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(sa.text("ALTER TABLE products ADD COLUMN IF NOT EXISTS barcode VARCHAR(64)"))
    op.execute(sa.text(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_products_tenant_barcode "
        "ON products (tenant_id, barcode) WHERE barcode IS NOT NULL"
    ))


def downgrade() -> None:
    op.execute(sa.text("DROP INDEX IF EXISTS uq_products_tenant_barcode"))
    op.execute(sa.text("ALTER TABLE products DROP COLUMN IF EXISTS barcode"))
