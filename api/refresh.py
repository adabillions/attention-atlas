"""Authenticated HTTP entry point for the daily Vercel cron."""

import hmac
import json
import os
from http.server import BaseHTTPRequestHandler

from scripts.cloud_publish import github_client, publish


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        secret = os.environ.get("CRON_SECRET", "")
        supplied = self.headers.get("Authorization", "")
        if not secret or not hmac.compare_digest(supplied.encode(), ("Bearer " + secret).encode()):
            self.reply(401, "unauthorized")
            return
        try:
            with github_client() as client:
                status = publish(client)
        except Exception as error:
            # Log only the type. Transport errors may carry request or credential details.
            print(f"Atlas refresh failed ({type(error).__name__})", flush=True)
            self.reply(503, "refresh_failed")
            return
        self.reply(200, status)

    def reply(self, code, status):
        body = json.dumps({"status": status}).encode()
        self.send_response(code)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
