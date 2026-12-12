import time

import firebase_admin
from firebase_admin import credentials, auth
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials

from app.core.config import settings
from app.core import spaces
from app.core.timing import add_auth_time

_bearer = HTTPBearer()

def _init_firebase():
    if not firebase_admin._apps:
        cred = credentials.Certificate(settings.FIREBASE_CREDENTIALS_PATH)
        firebase_admin.initialize_app(cred)

_init_firebase()


async def get_current_user(
    request: Request,
    token: HTTPAuthorizationCredentials = Depends(_bearer),
) -> dict:
    started = time.perf_counter()
    try:
        decoded = auth.verify_id_token(token.credentials)
        add_auth_time((time.perf_counter() - started) * 1000)
        # El espacio que eligió la app (core/spaces.py): desde acá, toda
        # consulta de este pedido ve sólo esa fila de quien pide.
        spaces.set_request(decoded["uid"], request.headers.get(spaces.HEADER))
        return decoded
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tu sesión venció o no es válida. Volvé a iniciar sesión.",
        )
