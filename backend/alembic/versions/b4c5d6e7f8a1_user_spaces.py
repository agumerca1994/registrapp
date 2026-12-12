"""Varios espacios con un mismo login: una fila de usuario por espacio.

`firebase_uid` deja de ser único: lo es `(firebase_uid, tenant_id)`.
`space_default` marca la fila que se usa cuando la app no dice en qué espacio
está (core/spaces.py); todas las filas que ya existen lo son.

Revision ID: b4c5d6e7f8a1
Revises: a3b4c5d6e7f9
"""
from alembic import op
import sqlalchemy as sa

revision = "b4c5d6e7f8a1"
down_revision = "a3b4c5d6e7f9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(sa.text("ALTER TABLE users DROP CONSTRAINT IF EXISTS users_firebase_uid_key"))
    op.execute(sa.text("DROP INDEX IF EXISTS users_firebase_uid_key"))
    op.execute(sa.text("CREATE INDEX IF NOT EXISTS ix_users_firebase_uid ON users (firebase_uid)"))
    op.execute(sa.text(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_users_firebase_uid_tenant ON users (firebase_uid, tenant_id)"))
    op.execute(sa.text(
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS space_default BOOLEAN NOT NULL DEFAULT true"))


def downgrade() -> None:
    op.execute(sa.text("ALTER TABLE users DROP COLUMN IF EXISTS space_default"))
    op.execute(sa.text("DROP INDEX IF EXISTS uq_users_firebase_uid_tenant"))
