#!/usr/bin/env python3
"""Build a fully self-contained single-file build of 词汇豹豹 (WordPals).

The normal www/ build (used by the APK and static server) keeps separate files.
This script inlines every stylesheet, script, the word bank, the title font,
the paper texture and the favicon into one HTML file that runs when opened
directly from a phone's file manager (file:// or content://).

Usage:
    python3 scripts/build_single.py [OUTPUT_HTML]
"""
from __future__ import annotations

import base64
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WWW = ROOT / "www"
DEFAULT_OUT = ROOT / "wordpals-single.html"

MIME = {
    ".ttf": "font/ttf",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
}


def data_uri(path: Path) -> str:
    mime = MIME.get(path.suffix.lower(), "application/octet-stream")
    encoded = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:{mime};base64,{encoded}"


def inline_css(css_path: Path) -> str:
    css = css_path.read_text(encoding="utf-8")

    def replace_url(match: re.Match) -> str:
        rel = match.group(2).strip()
        if rel.startswith(("data:", "http:", "https:", "//", "#")):
            return match.group(0)
        target = (css_path.parent / rel).resolve()
        if not target.is_file():
            raise FileNotFoundError(f"CSS asset not found: {target} (from {css_path})")
        return f"url('{data_uri(target)}')"

    # url("../fonts/x.ttf") / url('../img/grain.png') / url(x.png)
    css = re.sub(r"url\((['\"]?)([^'\")]+)\1\)", replace_url, css)
    return css


def inline_js(js_path: Path) -> str:
    js = js_path.read_text(encoding="utf-8")
    # An inline classic script ends at the first literal </script>, even inside
    # a string. Escape it (valid in JS strings/template strings and comments).
    return re.sub(r"</script", r"<\\/script", js, flags=re.IGNORECASE)


def main() -> None:
    out_path = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else DEFAULT_OUT
    html = (WWW / "index.html").read_text(encoding="utf-8")

    # A manifest and external files make no sense for a standalone document.
    html = re.sub(r"[ \t]*<link rel=\"manifest\"[^>]*>\r?\n?", "", html)

    icon_path = WWW / "icons" / "icon.svg"
    if icon_path.is_file():
        html = re.sub(
            r'<link rel="icon"[^>]*>',
            '<link rel="icon" href="%s" type="image/svg+xml">' % data_uri(icon_path),
            html,
        )

    def replace_stylesheet(match: re.Match) -> str:
        path = (WWW / match.group(1)).resolve()
        if not path.is_file():
            raise FileNotFoundError(f"Stylesheet not found: {path}")
        return "<style>\n/* %s */\n%s\n</style>" % (match.group(1), inline_css(path))

    html = re.sub(
        r'<link rel="stylesheet" href="([^"]+)">',
        replace_stylesheet,
        html,
    )

    def replace_script(match: re.Match) -> str:
        path = (WWW / match.group(1)).resolve()
        if not path.is_file():
            raise FileNotFoundError(f"Script not found: {path}")
        return "<script>\n/* %s */\n%s\n</script>" % (match.group(1), inline_js(path))

    html = re.sub(
        r'<script src="([^"]+)"></script>',
        replace_script,
        html,
    )

    # Tell app.js not to register a service worker for this standalone build.
    flag = '<script>window.WORDPALS_SINGLE_FILE = true;</script>\n  '
    marker = "  <script>\n"
    if marker not in html:
        raise RuntimeError("Could not find the first inlined script to insert the single-file flag")
    html = html.replace(marker, "  " + flag + "<script>\n", 1)

    # Keep the font licence close to the embedded font.
    license_path = WWW / "fonts" / "OFL.txt"
    if license_path.is_file():
        licence = license_path.read_text(encoding="utf-8")
        licence = licence.replace("--", "—")
        html = html.replace("</body>", "<!-- Embedded font licence (SIL Open Font License 1.1):\n%s\n-->\n</body>" % licence, 1)

    html = html.replace(
        "<!doctype html>",
        "<!doctype html>\n<!-- 词汇豹豹 WordPals · 单文件离线版 · 自动生成，请勿直接编辑；修改 www/ 后运行 scripts/build_single.py -->",
        1,
    )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(html, encoding="utf-8")
    print(f"Single-file build written: {out_path} ({out_path.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
