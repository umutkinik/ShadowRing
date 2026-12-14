#!/usr/bin/env python3
"""Postacı — yerelde çalışan küçük bir API istemcisi (Postman benzeri).

Bağımlılık yok; yalnızca Python 3 standart kütüphanesi.
Çalıştır:  python3 server.py   (tarayıcı kendiliğinden açılır)
"""
import base64
import gzip
import json
import os
import ssl
import sys
import time
import urllib.error
import urllib.request
import webbrowser
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
HOST = "127.0.0.1"
MAX_BODY = 20 * 1024 * 1024  # yanıt gövdesi için üst sınır (20 MB)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def send_request(spec):
    method = (spec.get("method") or "GET").upper()
    url = spec.get("url") or ""
    if not url.lower().startswith(("http://", "https://")):
        url = "http://" + url
    body = spec.get("body")
    data = body.encode("utf-8") if isinstance(body, str) and body != "" else None

    req = urllib.request.Request(url, data=data, method=method)
    for key, value in spec.get("headers") or []:
        if key:
            req.add_header(key, value)
    if not req.has_header("User-agent"):
        req.add_header("User-Agent", "Postaci/1.0")

    ctx = ssl.create_default_context()
    if not spec.get("verify", True):
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
    handlers = [urllib.request.HTTPSHandler(context=ctx)]
    if not spec.get("followRedirects", True):
        handlers.append(NoRedirect())
    opener = urllib.request.build_opener(*handlers)

    timeout = float(spec.get("timeout") or 30)
    started = time.perf_counter()
    try:
        resp = opener.open(req, timeout=timeout)
    except urllib.error.HTTPError as err:  # 4xx/5xx de geçerli bir yanıttır
        resp = err
    raw = resp.read(MAX_BODY + 1)
    elapsed = round((time.perf_counter() - started) * 1000)
    truncated = len(raw) > MAX_BODY
    raw = raw[:MAX_BODY]
    size = len(raw)

    encoding = (resp.headers.get("Content-Encoding") or "").lower()
    try:
        if encoding == "gzip":
            raw = gzip.decompress(raw)
        elif encoding == "deflate":
            raw = zlib.decompress(raw)
    except Exception:
        pass

    result = {
        "status": resp.status if hasattr(resp, "status") else resp.code,
        "statusText": resp.reason or "",
        "headers": [[k, v] for k, v in resp.headers.items()],
        "timeMs": elapsed,
        "size": size,
        "truncated": truncated,
        "url": resp.geturl() if hasattr(resp, "geturl") else url,
    }
    charset = resp.headers.get_content_charset() or "utf-8"
    try:
        result["body"] = raw.decode(charset)
        result["binary"] = False
    except (UnicodeDecodeError, LookupError):
        result["body"] = base64.b64encode(raw).decode("ascii")
        result["binary"] = True
    return result


class Handler(BaseHTTPRequestHandler):
    server_version = "Postaci/1.0"

    def log_message(self, *args):
        pass

    def _local_only(self):
        """Başka sitelerin bu yerel sunucu üzerinden istek atmasını engelle."""
        host = (self.headers.get("Host") or "").split(":")[0]
        if host not in ("127.0.0.1", "localhost"):
            return False
        origin = self.headers.get("Origin")
        if origin and origin.split("://")[-1].split(":")[0] not in ("127.0.0.1", "localhost"):
            return False
        return True

    def _json(self, code, payload):
        data = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if not self._local_only():
            return self._json(403, {"error": "forbidden"})
        if self.path.split("?")[0] in ("/", "/index.html"):
            with open(os.path.join(HERE, "index.html"), "rb") as fh:
                data = fh.read()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        if not self._local_only() or self.path != "/api/send":
            return self._json(403, {"error": "forbidden"})
        if "application/json" not in (self.headers.get("Content-Type") or ""):
            return self._json(415, {"error": "json bekleniyor"})
        try:
            length = int(self.headers.get("Content-Length") or 0)
            spec = json.loads(self.rfile.read(length) or b"{}")
            self._json(200, send_request(spec))
        except Exception as exc:  # ağ/DNS/SSL/zaman aşımı hataları arayüze gösterilir
            reason = getattr(exc, "reason", None)
            self._json(200, {"error": f"{type(exc).__name__}: {reason or exc}"})


def main():
    port = int(os.environ.get("PORT", "7788"))
    server = None
    for candidate in range(port, port + 20):
        try:
            server = ThreadingHTTPServer((HOST, candidate), Handler)
            break
        except OSError:
            continue
    if server is None:
        sys.exit("Boş port bulunamadı.")
    url = f"http://{HOST}:{server.server_address[1]}/"
    print(f"Postacı çalışıyor: {url}  (durdurmak için Ctrl+C)")
    if "--no-browser" not in sys.argv:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nKapatıldı.")


if __name__ == "__main__":
    main()
