import re
from typing import Any, List, Literal

from pydantic import BaseModel, Field, field_validator

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _normalize_email(value: str) -> str:
    value = (value or "").strip().lower()
    if not EMAIL_RE.match(value):
        raise ValueError("Ingresá un mail válido")
    return value


class RegisterRequest(BaseModel):
    email: str
    nickname: str = Field(..., min_length=2, max_length=30)
    password: str = Field(..., min_length=8, max_length=128)
    remember: bool = False

    _email = field_validator("email")(_normalize_email)

    @field_validator("nickname")
    @classmethod
    def _strip_nickname(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 2:
            raise ValueError("El apodo debe tener al menos 2 caracteres")
        return value


class LoginRequest(BaseModel):
    email: str
    password: str = Field(..., min_length=1, max_length=128)
    remember: bool = False

    _email = field_validator("email")(_normalize_email)


class ForgotPasswordRequest(BaseModel):
    email: str

    _email = field_validator("email")(_normalize_email)


class ResetPasswordRequest(BaseModel):
    token: str = Field(..., min_length=10)
    password: str = Field(..., min_length=8, max_length=128)


class ParticipantConfig(BaseModel):
    name: str = Field(..., min_length=1, max_length=50)
    isCebador: bool = False
    frequency: int = Field(1, ge=1, le=3)


class RoundConfig(BaseModel):
    participants: List[ParticipantConfig] = Field(..., min_length=2, max_length=30)
    holdingTimeSeconds: int = Field(60, ge=5, le=900)
    deliveryMode: Literal["circle", "random"] = "circle"
    termoCapacity: int = Field(10, ge=0, le=100)
    soundType: Literal["pava", "campana"] = "pava"


class SaveRoundRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    config: RoundConfig


class HistoryCreateRequest(BaseModel):
    group_name: str
    cebador_name: str
    total_rounds: int
    total_mates: int
    duration_seconds: int
    participants_data: Any
