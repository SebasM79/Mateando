import base64
import hashlib
import hmac
import os
import secrets
import smtplib
from email.message import EmailMessage
from typing import Optional

from fastapi import Request, Response
from itsdangerous import BadSignature, URLSafeTimedSerializer

SESSION_COOKIE = "mateando_session"
OAUTH_STATE_COOKIE = "mateando_oauth_state"
REMEMBER_MAX_AGE = 60 * 60 * 24 * 30
SESSION_MAX_AGE = 60 * 60 * 12
PBKDF2_ITERATIONS = 310_000

_secret = os.environ.get("SESSION_SECRET", "")
if not _secret:
    if os.environ.get("VERCEL"):
        raise RuntimeError("Falta la variable de entorno SESSION_SECRET en Vercel")
    print("[Mateando] SESSION_SECRET no configurado: usando una clave temporal de desarrollo.")
    _secret = secrets.token_urlsafe(32)

_serializer = URLSafeTimedSerializer(_secret, salt="mateando-session")
_state_serializer = URLSafeTimedSerializer(_secret, salt="mateando-oauth-state")


# ---------------- CONTRASEÑAS ----------------

def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, PBKDF2_ITERATIONS)
    return "pbkdf2_sha256${}${}${}".format(
        PBKDF2_ITERATIONS,
        base64.b64encode(salt).decode(),
        base64.b64encode(digest).decode(),
    )


def verify_password(password: str, stored: Optional[str]) -> bool:
    if not stored:
        return False
    try:
        algorithm, iterations, salt_b64, digest_b64 = stored.split("$")
        if algorithm != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac("sha256", password.encode(), base64.b64decode(salt_b64), int(iterations))
        return hmac.compare_digest(digest, base64.b64decode(digest_b64))
    except (ValueError, TypeError):
        return False


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# ---------------- COOKIES DE SESIÓN ----------------

def _is_https(request: Request) -> bool:
    proto = request.headers.get("x-forwarded-proto", request.url.scheme)
    return proto.split(",")[0].strip() == "https"


def set_session_cookie(response: Response, request: Request, user_id: int, remember: bool) -> None:
    token = _serializer.dumps({"uid": user_id, "r": bool(remember)})
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=REMEMBER_MAX_AGE if remember else None,
        httponly=True,
        samesite="lax",
        secure=_is_https(request),
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(SESSION_COOKIE, path="/")


def get_session_user_id(request: Request) -> Optional[int]:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        return None
    try:
        data = _serializer.loads(token, max_age=REMEMBER_MAX_AGE)
    except BadSignature:
        return None
    if not data.get("r"):
        try:
            _serializer.loads(token, max_age=SESSION_MAX_AGE)
        except BadSignature:
            return None
    return data.get("uid")


# ---------------- OAUTH STATE (ANTI-CSRF) ----------------

def new_oauth_state(response: Response, request: Request) -> str:
    state = secrets.token_urlsafe(24)
    response.set_cookie(
        OAUTH_STATE_COOKIE,
        _state_serializer.dumps(state),
        max_age=600,
        httponly=True,
        samesite="lax",
        secure=_is_https(request),
        path="/",
    )
    return state


def check_oauth_state(request: Request, state: Optional[str]) -> bool:
    signed = request.cookies.get(OAUTH_STATE_COOKIE)
    if not signed or not state:
        return False
    try:
        expected = _state_serializer.loads(signed, max_age=600)
    except BadSignature:
        return False
    return hmac.compare_digest(expected, state)


# ---------------- URL PÚBLICA ----------------

def public_base_url(request: Request) -> str:
    configured = os.environ.get("PUBLIC_BASE_URL", "").rstrip("/")
    if configured:
        return configured
    proto = request.headers.get("x-forwarded-proto", request.url.scheme).split(",")[0].strip()
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
    return f"{proto}://{host.split(',')[0].strip()}"


# ---------------- EMAIL (GMAIL SMTP) ----------------

def send_password_reset_email(to_email: str, nickname: str, link: str) -> None:
    gmail_user = os.environ.get("GMAIL_USER", "")
    gmail_password = os.environ.get("GMAIL_APP_PASSWORD", "")
    if not gmail_user or not gmail_password:
        print(f"[Mateando] Email no configurado. Link de recuperación para {to_email}: {link}")
        return

    msg = EmailMessage()
    msg["Subject"] = "Mateando - Recuperar contraseña"
    msg["From"] = f"Mateando <{gmail_user}>"
    msg["To"] = to_email
    msg.set_content(
        f"Hola {nickname}!\n\n"
        f"Recibimos un pedido para cambiar tu contraseña de Mateando.\n"
        f"Entrá a este link para elegir una nueva (vence en 1 hora):\n\n{link}\n\n"
        f"Si no fuiste vos, ignorá este mail."
    )
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=15) as smtp:
        smtp.login(gmail_user, gmail_password)
        smtp.send_message(msg)
