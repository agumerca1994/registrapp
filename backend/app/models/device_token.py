from datetime import datetime
from sqlalchemy import String, DateTime, ForeignKey, Index, func
from sqlalchemy.orm import Mapped, mapped_column
from app.core.database import Base


class DeviceToken(Base):
    """Un token de FCM: una instalación del navegador/PWA de un usuario.

    Es por dispositivo y no por usuario: la misma persona entra desde el
    iPhone instalado en la pantalla de inicio y desde Chrome en la compu, y
    cada uno tiene su token. Notificar significa mandarle a todos los tokens
    vivos de esa persona.

    Lo único es (token, usuario): con varias cuentas abiertas en el mismo
    celular (frontend lib/accounts.ts) el token es de cada una. Las que ya no
    tienen sesión en ese navegador las saca el alta, que recibe la lista de las
    que siguen abiertas; un cliente que no la manda deja el token a nombre de
    quien lo registra, como antes, para que dos personas que se turnan el mismo
    navegador no reciban los avisos de la otra.
    """

    __tablename__ = "device_tokens"
    __table_args__ = (Index("uq_device_tokens_token_user", "token", "user_id", unique=True),)

    id: Mapped[int] = mapped_column(primary_key=True)
    tenant_id: Mapped[int] = mapped_column(ForeignKey("tenants.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token: Mapped[str] = mapped_column(String(512), index=True)
    # Sólo para poder mirar desde dónde entra la gente cuando algo no llega;
    # nada de la lógica depende de esto.
    platform: Mapped[str | None] = mapped_column(String(40), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    # Lo refresca cada alta: FCM rota tokens y los deja de entregar sin avisar,
    # así que esta fecha es lo que permite distinguir un dispositivo vivo de uno
    # que no vuelve desde hace meses.
    last_seen_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
