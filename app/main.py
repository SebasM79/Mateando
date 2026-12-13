import os
import secrets
import urllib.parse
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

try:
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
except ImportError:
    pass

import requests
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from app import database as db
from app.models import (
    ForgotPasswordRequest, HistoryCreateRequest, LoginRequest, RegisterRequest,
    ResetPasswordRequest, SaveRoundRequest,
)
from app.security import (
    check_oauth_state, clear_session_cookie, get_session_user_id, hash_password, hash_token,
    new_oauth_state, public_base_url, send_password_reset_email, set_session_cookie, verify_password,
)

db.init_db()

app = FastAPI(
    title="Mateando - Gestor Inteligente de Rondas de Mate",
    description="Aplicación web para coordinar rondas de mate, tiempos de cebado y avisos.",
    version="2.0.0",
)

STATIC_DIR = Path(__file__).resolve().parent / "static"
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID", "")
GOOGLE_CLIENT_SECRET = os.environ.get("GOOGLE_CLIENT_SECRET", "")


@app.get("/")
def serve_index():
    return FileResponse(STATIC_DIR / "index.html")


def require_user(request: Request) -> dict:
    user_id = get_session_user_id(request)
    user = db.get_user_by_id(user_id) if user_id else None
    if not user:
        raise HTTPException(status_code=401, detail="Tenés que iniciar sesión")
    return user


# ---------------- AUTENTICACIÓN CON MAIL Y CONTRASEÑA ----------------

@app.post("/api/auth/register")
def register(data: RegisterRequest, request: Request, response: Response):
    if db.get_user_by_email(data.email):
        raise HTTPException(status_code=409, detail="Ya existe una cuenta con ese mail")
    user = db.create_user(data.email, data.nickname, hash_password(data.password))
    set_session_cookie(response, request, user["id"], data.remember)
    return {"user": user}


@app.post("/api/auth/login")
def login(data: LoginRequest, request: Request, response: Response):
    user = db.get_user_by_email(data.email)
    if not user or not verify_password(data.password, user["password_hash"]):
        if user and not user["password_hash"] and user["google_sub"]:
            raise HTTPException(status_code=401, detail="Esta cuenta se creó con Google. Entrá con Google o recuperá la contraseña.")
        raise HTTPException(status_code=401, detail="Mail o contraseña incorrectos")
    set_session_cookie(response, request, user["id"], data.remember)
    return {"user": {"id": user["id"], "email": user["email"], "nickname": user["nickname"]}}


@app.post("/api/auth/logout")
def logout(response: Response):
    clear_session_cookie(response)
    return {"success": True}


@app.get("/api/auth/me")
def me(request: Request):
    user_id = get_session_user_id(request)
    user = db.get_user_by_id(user_id) if user_id else None
    return {"user": user}


@app.post("/api/auth/forgot")
def forgot_password(data: ForgotPasswordRequest, request: Request):
    user = db.get_user_by_email(data.email)
    if user:
        token = secrets.token_urlsafe(32)
        db.create_password_reset(user["id"], hash_token(token), datetime.now(timezone.utc) + timedelta(hours=1))
        link = f"{public_base_url(request)}/?reset_token={urllib.parse.quote(token)}"
        try:
            send_password_reset_email(user["email"], user["nickname"], link)
        except Exception as e:
            print(f"[Mateando] Error enviando mail de recuperación: {e}")
            raise HTTPException(status_code=500, detail="No se pudo enviar el mail. Probá de nuevo más tarde.")
    return {"success": True}


@app.post("/api/auth/reset")
def reset_password(data: ResetPasswordRequest):
    user_id = db.consume_password_reset(hash_token(data.token))
    if not user_id:
        raise HTTPException(status_code=400, detail="El link es inválido o ya venció. Pedí uno nuevo.")
    db.update_password(user_id, hash_password(data.password))
    return {"success": True}


# ---------------- GOOGLE OAUTH ----------------

@app.get("/api/auth/google/config")
def google_auth_config():
    return {"configured": bool(GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)}


def _google_redirect_uri(request: Request) -> str:
    return f"{public_base_url(request)}/api/auth/google/callback"


@app.get("/api/auth/google/login")
def google_auth_login(request: Request):
    if not (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET):
        return RedirectResponse(url="/?auth_error=google_no_configurado")

    response = RedirectResponse(url="/")
    state = new_oauth_state(response, request)
    params = {
        "client_id": GOOGLE_CLIENT_ID,
        "redirect_uri": _google_redirect_uri(request),
        "response_type": "code",
        "scope": "openid email profile",
        "prompt": "select_account consent",
        "state": state,
    }
    response.headers["location"] = f"https://accounts.google.com/o/oauth2/v2/auth?{urllib.parse.urlencode(params)}"
    return response


@app.get("/api/auth/google/callback")
def google_auth_callback(request: Request, code: Optional[str] = None, state: Optional[str] = None, error: Optional[str] = None):
    if error or not code:
        return RedirectResponse(url=f"/?auth_error={urllib.parse.quote(error or 'google_cancelado')}")
    if not check_oauth_state(request, state):
        return RedirectResponse(url="/?auth_error=google_estado_invalido")

    try:
        token_res = requests.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": GOOGLE_CLIENT_ID,
                "client_secret": GOOGLE_CLIENT_SECRET,
                "redirect_uri": _google_redirect_uri(request),
                "grant_type": "authorization_code",
            },
            timeout=10,
        )
        access_token = token_res.json().get("access_token")
        if not access_token:
            return RedirectResponse(url="/?auth_error=google_token_fallido")

        profile = requests.get(
            "https://openidconnect.googleapis.com/v1/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=10,
        ).json()
    except requests.RequestException:
        return RedirectResponse(url="/?auth_error=google_sin_conexion")

    google_sub = profile.get("sub")
    email = (profile.get("email") or "").strip().lower()
    if not google_sub or not email or not profile.get("email_verified"):
        return RedirectResponse(url="/?auth_error=google_mail_no_verificado")

    user = db.get_user_by_google_sub(google_sub)
    if not user:
        user = db.get_user_by_email(email)
        if user:
            db.link_google_account(user["id"], google_sub)
        else:
            nickname = (profile.get("given_name") or profile.get("name") or email.split("@")[0]).strip()[:30]
            user = db.create_user(email, nickname, None, google_sub)

    response = RedirectResponse(url="/?google=ok")
    set_session_cookie(response, request, user["id"], remember=True)
    response.delete_cookie("mateando_oauth_state", path="/")
    return response


# ---------------- RONDAS GUARDADAS (POR USUARIO) ----------------

@app.get("/api/rounds")
def list_rounds(request: Request):
    user = require_user(request)
    return {"rounds": db.list_rounds(user["id"])}


@app.post("/api/rounds")
def create_round(data: SaveRoundRequest, request: Request):
    user = require_user(request)
    round_id = db.create_round(user["id"], data.name.strip(), data.config.model_dump())
    return {"success": True, "id": round_id}


@app.put("/api/rounds/{round_id}")
def update_round(round_id: int, data: SaveRoundRequest, request: Request):
    user = require_user(request)
    if not db.update_round(user["id"], round_id, data.name.strip(), data.config.model_dump()):
        raise HTTPException(status_code=404, detail="Ronda no encontrada")
    return {"success": True, "id": round_id}


@app.delete("/api/rounds/{round_id}")
def remove_round(round_id: int, request: Request):
    user = require_user(request)
    if not db.delete_round(user["id"], round_id):
        raise HTTPException(status_code=404, detail="Ronda no encontrada")
    return {"success": True}


# ---------------- HISTORIAL ----------------

@app.post("/api/history")
def record_history(data: HistoryCreateRequest, request: Request):
    history_id = db.save_session_history(
        user_id=get_session_user_id(request),
        group_name=data.group_name,
        cebador_name=data.cebador_name,
        total_rounds=data.total_rounds,
        total_mates=data.total_mates,
        duration_seconds=data.duration_seconds,
        participants_data=data.participants_data,
    )
    return {"success": True, "history_id": history_id}
