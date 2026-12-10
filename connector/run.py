"""Start OrderBot:  python run.py   (listens on 127.0.0.1:8000 by default)."""
import uvicorn

from app.config import load_settings
from app.web.main import create_app

if __name__ == "__main__":
    s = load_settings()
    uvicorn.run(create_app(s), host=s.bind_host, port=8000, proxy_headers=False)
