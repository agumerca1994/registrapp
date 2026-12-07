"""product_photos + products.photo_rev: la foto de cada producto, en la base

Revision ID: b2c3d4e5f6a8
Revises: a1b2c3d4e5f7
"""
import sqlalchemy as sa
from alembic import op

revision = "b2c3d4e5f6a8"
down_revision = "a1b2c3d4e5f7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(sa.text("ALTER TABLE products ADD COLUMN IF NOT EXISTS photo_rev INTEGER"))
    op.execute(sa.text("""
        CREATE TABLE IF NOT EXISTS product_photos (
            product_id INTEGER PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
            tenant_id INTEGER NOT NULL REFERENCES tenants(id),
            content BYTEA NOT NULL,
            mime VARCHAR(20) NOT NULL,
            updated_at TIMESTAMP NOT NULL DEFAULT now()
        )
    """))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_product_photos_tenant_id ON product_photos (tenant_id)"))


def downgrade() -> None:
    op.execute(sa.text("DROP TABLE IF EXISTS product_photos"))
    op.execute(sa.text("ALTER TABLE products DROP COLUMN IF EXISTS photo_rev"))
