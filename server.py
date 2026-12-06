from base64 import b64encode
from hmac import compare_digest
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from random import SystemRandom
from secrets import token_urlsafe
from uuid import uuid4
import argparse
import json
import os
import sqlite3

ROOT = Path(__file__).resolve().parent
FILES = {
    "/": ("participant.html", "text/html"),
    "/participant.js": ("participant.js", "text/javascript"),
    "/amigo": ("reveal.html", "text/html"),
    "/reveal.js": ("reveal.js", "text/javascript"),
    "/styles.css": ("styles.css", "text/css"),
    "/admin": ("index.html", "text/html"),
    "/app.js": ("app.js", "text/javascript"),
}


class GiroHandler(BaseHTTPRequestHandler):
    def send_content(self, status, content, content_type, headers=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type + "; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(content)

    def send_json(self, status, content):
        self.send_content(status, json.dumps(content).encode("utf-8"), "application/json")

    def require_admin(self):
        received = self.headers.get("Authorization", "").encode("utf-8")
        if compare_digest(received, self.server.admin_auth):
            return True
        self.send_content(
            HTTPStatus.UNAUTHORIZED, b"Acceso reservado al administrador.", "text/plain",
            {"WWW-Authenticate": 'Basic realm="Giro admin", charset="UTF-8"'},
        )
        return False

    def do_GET(self):
        path, _, query = self.path.partition("?")
        if path in ("/admin", "/app.js", "/api/participants") and not self.require_admin():
            return
        if path == "/api/participants":
            from urllib.parse import parse_qs
            try:
                after = int(parse_qs(query).get("after", ["0"])[0])
                if not 0 <= after < 2**63:
                    raise ValueError
            except ValueError:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Solicitud inválida."})
                return
            from contextlib import closing
            with closing(sqlite3.connect(self.server.database)) as connection:
                rows = connection.execute(
                    "SELECT id, name FROM submissions WHERE id > ? ORDER BY id LIMIT 250", (after,)
                ).fetchall()
            self.send_json(HTTPStatus.OK, [{"id": identifier, "name": name} for identifier, name in rows])
            return
        if path not in FILES:
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        filename, content_type = FILES[path]
        self.send_content(HTTPStatus.OK, (ROOT / filename).read_bytes(), content_type)

    def do_POST(self):
        if self.path not in ("/api/join", "/api/secret-draw", "/api/reveal"):
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        if self.path == "/api/secret-draw" and not self.require_admin():
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            limit = 4096 if self.path == "/api/join" else 1048576
            if self.headers.get_content_type() != "application/json" or not 0 < length <= limit:
                raise ValueError
            data = json.loads(self.rfile.read(length))
            if not isinstance(data, dict):
                raise ValueError
        except (ValueError, TypeError):
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Solicitud inválida."})
            return
        if self.path != "/api/join":
            self.handle_secret(data)
            return
        try:
            name = data["name"].strip()
            if not name or len(name) > 120:
                raise ValueError
        except (ValueError, KeyError, TypeError, AttributeError):
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Ingresa un nombre de 1 a 120 caracteres."})
            return
        from contextlib import closing
        with closing(sqlite3.connect(self.server.database)) as connection, connection:
            connection.execute("INSERT INTO submissions (name) VALUES (?)", (name,))
        self.send_json(HTTPStatus.CREATED, {"ok": True})

    def handle_secret(self, data):
        from contextlib import closing
        from unicodedata import normalize
        with closing(sqlite3.connect(self.server.database)) as connection, connection:
            if self.path == "/api/reveal":
                token = data.get("token")
                recipient = connection.execute(
                    "SELECT recipient FROM secret_draw WHERE token = ?", (token,)
                ).fetchone() if isinstance(token, str) else None
                if recipient:
                    self.send_json(HTTPStatus.OK, {"recipient": recipient[0]})
                else:
                    self.send_json(HTTPStatus.NOT_FOUND, {"error": "El enlace no es válido o pertenece a un sorteo anterior."})
                return
            names = data.get("names")
            if not isinstance(names, list) or len(names) < 2 or any(
                not isinstance(name, str) or not name.strip() for name in names
            ):
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Agrega al menos dos participantes con nombre."})
                return
            if len({normalize("NFC", name.strip()).lower() for name in names}) != len(names):
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": "Hay nombres repetidos. Usa el apellido u otro dato para distinguirlos."})
                return
            order = list(range(len(names)))
            SystemRandom().shuffle(order)
            links = [{"name": name, "token": str(uuid4())} for name in names]
            connection.execute("DELETE FROM secret_draw")
            connection.executemany(
                "INSERT INTO secret_draw (token, recipient) VALUES (?, ?)",
                ((links[giver]["token"], names[order[(index + 1) % len(order)]]) for index, giver in enumerate(order)),
            )
        self.send_json(HTTPStatus.CREATED, {"links": links})


def main():
    from contextlib import closing
    parser = argparse.ArgumentParser(description="Servidor local de Giro")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--database", type=Path, required=True)
    args = parser.parse_args()
    password = os.environ.get("GIRO_ADMIN_PASSWORD") or token_urlsafe(15)
    with closing(sqlite3.connect(args.database)) as connection, connection:
        connection.execute("CREATE TABLE IF NOT EXISTS submissions (id INTEGER PRIMARY KEY, name TEXT NOT NULL)")
        connection.execute("CREATE TABLE IF NOT EXISTS secret_draw (token TEXT PRIMARY KEY, recipient TEXT NOT NULL)")
    with ThreadingHTTPServer(("127.0.0.1", args.port), GiroHandler) as server:
        server.database = args.database
        server.admin_auth = b"Basic " + b64encode(f"admin:{password}".encode("utf-8"))
        print(f"Participantes: http://127.0.0.1:{args.port}/", flush=True)
        print(f"Administrador: http://127.0.0.1:{args.port}/admin", flush=True)
        if not os.environ.get("GIRO_ADMIN_PASSWORD"):
            print(f"Usuario admin | Contraseña: {password}", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    main()
