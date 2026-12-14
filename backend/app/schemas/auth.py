from pydantic import BaseModel, EmailStr


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ForgotPasswordResponse(BaseModel):
    email: EmailStr
    new_password: str
    note: str = (
        "ВРЕМЕННО: новый пароль возвращается прямо в ответе API, потому что отправка email ещё "
        "не подключена. Как только настроим email-провайдера, этот эндпоинт будет только отправлять "
        "пароль на почту и перестанет возвращать его в ответе."
    )
