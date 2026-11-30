"""users.activation_nudged_at: el aviso único a quien se registró y no cargó nada

Revision ID: w5x6y7z8a9b0
Revises: v4w5x6y7z8a9
"""
import sqlalchemy as sa
from alembic import op

revision = "w5x6y7z8a9b0"
down_revision = "v4w5x6y7z8a9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(sa.text("ALTER TABLE users ADD COLUMN IF NOT EXISTS activation_nudged_at TIMESTAMP WITHOUT TIME ZONE"))


def downgrade() -> None:
    op.execute(sa.text("ALTER TABLE users DROP COLUMN IF EXISTS activation_nudged_at"))
