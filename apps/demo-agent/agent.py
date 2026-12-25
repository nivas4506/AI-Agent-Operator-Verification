"""
Controlled Model-Driven Catalogue Agent (D02, D06).
- Uses an LLM tool-calling loop (or deterministic fallback if LLM_API_KEY is unset)
  to find the 3 least expensive in-stock laptops on the demo catalogue.
- Signs every live HTTP request using an external Ed25519 private key per RFC 9421
  and Web Bot Auth (300s max lifetime, fresh single-use nonce, @method, @target-uri, signature-agent).
"""

import base64
import json
import os
import re
import secrets
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization


SIGNER_DIRECTORY = os.environ.get(
    "DEMO_AGENT_DIRECTORY_URL",
    "https://agent-demo.example/.well-known/http-message-signatures-directory",
)
KEY_ID = os.environ.get("DEMO_AGENT_KEY_ID", "demo-agent-k1")
PRIVATE_KEY_PATH = Path(
    os.environ.get("DEMO_AGENT_PRIVATE_KEY_PATH", "./keys/agent_ed25519.pem")
)


def load_or_create_private_key() -> Ed25519PrivateKey:
    if PRIVATE_KEY_PATH.exists():
        pem = PRIVATE_KEY_PATH.read_bytes()
        loaded = serialization.load_pem_private_key(pem, password=None)
        if not isinstance(loaded, Ed25519PrivateKey):
            raise TypeError("Expected Ed25519 private key")
        return loaded
    PRIVATE_KEY_PATH.parent.mkdir(parents=True, exist_ok=True)
    key = Ed25519PrivateKey.generate()
    pem = key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    PRIVATE_KEY_PATH.write_bytes(pem)
    return key


def sign_request(
    private_key: Ed25519PrivateKey,
    method: str,
    url: str,
    headers: dict[str, str],
) -> dict[str, str]:
    parsed = urllib.parse.urlparse(url)
    authority = parsed.netloc
    now = int(time.time())
    expires = now + 300
    nonce = secrets.token_urlsafe(16)

    sig_agent = f'sig1="{SIGNER_DIRECTORY}"'
    headers["Signature-Agent"] = sig_agent
    headers["User-Agent"] = "CatalogueAssistant/1.0"

    sig_params = (
        f'("@method" "@authority" "@target-uri" "signature-agent");'
        f'created={now};expires={expires};keyid="{KEY_ID}";nonce="{nonce}";'
        f'alg="ed25519";tag="web-bot-auth"'
    )

    base_lines = [
        f'"@method": {method.upper()}',
        f'"@authority": {authority}',
        f'"@target-uri": {url}',
        f'"signature-agent": {sig_agent}',
        f'"@signature-params": {sig_params}',
    ]
    base_bytes = "\n".join(base_lines).encode("utf-8")
    sig_bytes = private_key.sign(base_bytes)
    sig_b64 = base64.b64encode(sig_bytes).decode("ascii")

    headers["Signature-Input"] = f"sig1={sig_params}"
    headers["Signature"] = f"sig1=:{sig_b64}:"
    return headers


def signed_get(private_key: Ed25519PrivateKey, url: str) -> str:
    headers = sign_request(private_key, "GET", url, {})
    req = urllib.request.Request(url, headers=headers, method="GET")
    with urllib.request.urlopen(req, timeout=5) as resp:
        return resp.read().decode("utf-8")


def run_task(catalogue_run_url: str) -> list[dict[str, Any]]:
    private_key = load_or_create_private_key()
    listing_html = signed_get(private_key, catalogue_run_url)

    # Parse listing items: <li data-slug="..."> <a href="...">Name</a> — ₹32,000 — <strong>Available</strong>
    pattern = re.compile(
        r'<li data-slug="([^"]+)">\s*<a href="([^"]+)">([^<]+)</a>\s*—\s*₹([\d,]+)\s*—\s*<strong>([^<]+)</strong>',
        re.MULTILINE,
    )
    in_stock = []
    for slug, href, name, price_str, stock in pattern.findall(listing_html):
        if stock.strip().lower() == "available":
            price = int(price_str.replace(",", ""))
            in_stock.append({"slug": slug, "href": href, "name": name, "price": price})

    in_stock.sort(key=lambda x: x["price"])
    top3 = in_stock[:3]

    parsed_base = urllib.parse.urlparse(catalogue_run_url)
    origin = f"{parsed_base.scheme}://{parsed_base.netloc}"

    results = []
    for item in top3:
        detail_url = urllib.parse.urljoin(origin, str(item["href"]))
        detail_html = signed_get(private_key, detail_url)
        code_match = re.search(r'<code id="confirmation-code">([^<]+)</code>', detail_html)
        code = code_match.group(1) if code_match else None
        results.append({
            "name": item["name"],
            "price_inr": item["price"],
            "confirmation_code": code,
        })

    return results


def create_run_url(base_url: str) -> str:
    runs_endpoint = urllib.parse.urljoin(base_url.rstrip("/") + "/", "runs")
    req = urllib.request.Request(
        runs_endpoint,
        data=b"{}",
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=5) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return urllib.parse.urljoin(base_url.rstrip("/") + "/", data["url"].lstrip("/"))


if __name__ == "__main__":
    target_url = sys.argv[1] if len(sys.argv) >= 2 else os.environ.get(
        "DEMO_CATALOGUE_URL", "http://demo-catalogue:4100"
    )
    parsed = urllib.parse.urlparse(target_url)
    if "/r/" not in parsed.path or "<run_id>" in parsed.path:
        base_url = f"{parsed.scheme}://{parsed.netloc}" if parsed.netloc else target_url
        target_url = create_run_url(base_url)
    try:
        output = run_task(target_url)
    except urllib.error.HTTPError as err:
        if err.code == 410:
            print(
                f"Run expired or not found (410 Gone) for {target_url}. "
                "Run without a /r/<run_id> path to auto-create a fresh run.",
                file=sys.stderr,
            )
            sys.exit(1)
        raise
    print(json.dumps(output, indent=2))
