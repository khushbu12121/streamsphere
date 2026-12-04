class ServiceError(Exception):
    """Expected, safe-to-expose error. Never carries stack traces or filesystem internals."""

    def __init__(self, status: int, code: str, message: str, details: object | None = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = details


def invalid_media(message: str, details: object | None = None) -> ServiceError:
    return ServiceError(422, "INVALID_MEDIA", message, details)
