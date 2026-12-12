"""Un dispositivo, varias cuentas: el token de FCM deja de ser único solo.

Con varias cuentas abiertas en el mismo celular (frontend lib/accounts.ts), el
mismo token pertenece a cada una. Lo único pasa a ser (token, usuario).

Revision ID: f2a3b4c5d6e8
Revises: e1f2a3b4c5d7
"""
from alembic import op
import sqlalchemy as sa

revision = "f2a3b4c5d6e8"
down_revision = "e1f2a3b4c5d7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(sa.text("DROP INDEX IF EXISTS ix_device_tokens_token"))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_device_tokens_token ON device_tokens (token)"))
    op.execute(sa.text(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_device_tokens_token_user ON device_tokens (token, user_id)"))


def downgrade() -> None:
    op.execute(sa.text("DROP INDEX IF EXISTS uq_device_tokens_token_user"))
    op.execute(sa.text("DROP INDEX IF EXISTS ix_device_tokens_token"))
    op.execute(sa.text("CREATE UNIQUE INDEX IF NOT EXISTS ix_device_tokens_token ON device_tokens (token)"))
