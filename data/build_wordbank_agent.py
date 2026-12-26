#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build an offline English-Chinese word bank from ECDICT.

Data source (MIT License):
    https://github.com/skywind3000/ECDICT
    https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv

Default usage:
    python3 build_wordbank.py

The script reads raw/ecdict.csv next to this file. If it is missing it tries
to download it from the ECDICT mirrors. It writes:
    wordbank.js (+ wordbank.partNN.js if the data is too large for one file)
    wordbank.json (standalone backup)
    stats.json
    README.md
    ATTRIBUTION.md

Only the Python standard library is required.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import html
import json
import os
import re
import sys
import unicodedata
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_CSV = SCRIPT_DIR / "raw" / "ecdict.csv"
DEFAULT_MAX_BYTES = 12_000_000

ECDICT_REPO = "https://github.com/skywind3000/ECDICT"
ECDICT_LICENSE_URL = "https://github.com/skywind3000/ECDICT/blob/master/LICENSE"
ECDICT_URLS = [
    "https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv",
    "https://github.com/skywind3000/ECDICT/raw/master/ecdict.csv",
    "https://cdn.jsdelivr.net/gh/skywind3000/ECDICT@master/ecdict.csv",
]

REQUIRED_COLUMNS = [
    "word",
    "phonetic",
    "definition",
    "translation",
    "collins",
    "oxford",
    "tag",
    "bnc",
    "frq",
    "exchange",
]

MAX_WORD_LEN = 20
PRIMARY_MAX_WORD_LEN = 11
MAX_TRANSLATION_LEN = 120
MAX_DEFINITION_LEN = 100
MAX_EXCHANGE_LEN = 100
MAX_PHONETIC_LEN = 60
COMMON_WORDS = ["abandon", "ambition", "achieve"]
CN_TZ = timezone(timedelta(hours=8))

LEVELS = [
    {
        "id": "primary",
        "name": "小学",
        "nameEn": "Primary school",
        "ecdictTag": None,
        "source": "ECDICT zk 标签 + 频率/核心词规则推断（ECDICT 无 primary 标签）",
    },
    {
        "id": "zk",
        "name": "初中/中考",
        "nameEn": "Junior high school / Zhongkao",
        "ecdictTag": "zk",
        "source": "ECDICT tag: zk",
    },
    {
        "id": "gk",
        "name": "高中/高考",
        "nameEn": "Senior high school / Gaokao",
        "ecdictTag": "gk",
        "source": "ECDICT tag: gk",
    },
    {
        "id": "cet4",
        "name": "大学四级 CET4",
        "nameEn": "CET-4",
        "ecdictTag": "cet4",
        "source": "ECDICT tag: cet4",
    },
    {
        "id": "cet6",
        "name": "大学六级 CET6",
        "nameEn": "CET-6",
        "ecdictTag": "cet6",
        "source": "ECDICT tag: cet6",
    },
    {
        "id": "ky",
        "name": "考研",
        "nameEn": "Postgraduate entrance exam",
        "ecdictTag": "ky",
        "source": "ECDICT tag: ky",
    },
    {
        "id": "toefl",
        "name": "托福 TOEFL",
        "nameEn": "TOEFL",
        "ecdictTag": "toefl",
        "source": "ECDICT tag: toefl",
    },
    {
        "id": "ielts",
        "name": "雅思 IELTS",
        "nameEn": "IELTS",
        "ecdictTag": "ielts",
        "source": "ECDICT tag: ielts",
    },
    {
        "id": "gre",
        "name": "GRE",
        "nameEn": "GRE",
        "ecdictTag": "gre",
        "source": "ECDICT tag: gre",
    },
]

TAG_TO_LEVEL = {
    item["ecdictTag"]: item["id"] for item in LEVELS if item["ecdictTag"]
}

FIELD_DOCS = {
    "w": "单词（小写；仅 ASCII 字母及连字符/撇号）",
    "p": "音标（IPA；无则空字符串）",
    "t": "简洁中文释义（最多 120 字符）",
    "lv": "所属学段 id 数组，顺序与 levels 一致",
    "fr": "词频排名（越小越常见；无则 null）",
    "d": "英文释义（截短，最多 100 字符；可选）",
    "ex": "ECDICT exchange 词形变化字符串（可选）",
    "col": "柯林斯星级 1-5（可选）",
    "ox": "牛津核心词标记：1（可选）",
}

_CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")
_WORD_RE = re.compile(r"^[a-z]+(?:['-][a-z]+)*$")
_TAG_SPLIT_RE = re.compile(r"[\s,;|/]+")
_SPACE_RE = re.compile(r"[ \t\u00a0\u3000]+")
_HTML_COMMENT_RE = re.compile(r"<!--.*?-->", re.DOTALL)
_HTML_BR_RE = re.compile(r"<\s*br\s*/?\s*>", re.IGNORECASE)
_HTML_BLOCK_END_RE = re.compile(
    r"</\s*(?:p|div|li|tr|td|th|h[1-6])\s*>", re.IGNORECASE
)
_HTML_TAG_RE = re.compile(r"</?\s*[A-Za-z][^<>]{0,300}>")


class BuildError(Exception):
    """A user-facing build error."""


# ---------------------------------------------------------------------------
# Text cleaning
# ---------------------------------------------------------------------------


def _to_text(value):
    if value is None:
        return ""
    if isinstance(value, bytes):
        return value.decode("utf-8", "replace")
    return str(value)


def _preclean(raw):
    """Remove HTML, decode literal newline escapes, and drop control chars."""
    text = _to_text(raw)
    if not text:
        return ""

    text = html.unescape(text)
    text = _HTML_COMMENT_RE.sub(" ", text)
    text = _HTML_BR_RE.sub("\n", text)
    text = _HTML_BLOCK_END_RE.sub("\n", text)
    text = _HTML_TAG_RE.sub(" ", text)

    # ECDICT stores line breaks either as real newlines or as the two
    # characters backslash + n. Normalise the literal escapes first.
    text = text.replace("\\r\\n", "\n")
    text = text.replace("\\n", "\n")
    text = text.replace("\\r", "\n")
    text = text.replace("\\t", " ")
    text = text.replace('\\"', '"')
    text = text.replace("\\'", "'")
    text = text.replace("\r\n", "\n")
    text = text.replace("\r", "\n")

    # Drop Unicode control/format characters (keeping newline and tab).
    text = "".join(
        ch
        for ch in text
        if ch in "\n\t" or unicodedata.category(ch)[0] != "C"
    )
    text = text.replace("\u00a0", " ").replace("\u3000", " ")
    return text


def clean_single_line(raw):
    text = _preclean(raw)
    text = text.replace("\n", " ").replace("\t", " ")
    return _SPACE_RE.sub(" ", text).strip()


def clean_lines(raw, joiner):
    """Clean a multi-line field and join its unique non-empty lines."""
    text = _preclean(raw)
    result = []
    seen = set()
    for line in text.split("\n"):
        line = line.replace("\t", " ")
        line = _SPACE_RE.sub(" ", line).strip()
        line = line.strip(";； ")
        if not line or line in seen:
            continue
        seen.add(line)
        result.append(line)
    return joiner.join(result)


def clip_text(text, limit):
    if len(text) <= limit:
        return text
    if limit <= 1:
        return text[:limit]
    cut = text[: limit - 1].rstrip(" ;；,，、")
    return cut + "…"


def normalize_word(raw):
    word = unicodedata.normalize("NFKC", _to_text(raw)).strip().lower()
    word = word.replace("\u2019", "'").replace("\u2018", "'")
    word = word.replace("\u00b4", "'").replace("\u02bc", "'")
    word = word.replace("\u2032", "'").replace("`", "'")
    for dash in ("\u2010", "\u2011", "\u2012", "\u2013", "\u2014", "\u2212"):
        word = word.replace(dash, "-")
    return word.strip("'-")


def clean_phonetic(raw):
    phonetic = clean_single_line(raw)
    if len(phonetic) >= 2:
        pairs = (("/", "/"), ("[", "]"), ("(", ")"))
        for left, right in pairs:
            if phonetic.startswith(left) and phonetic.endswith(right):
                phonetic = phonetic[1:-1].strip()
                break
    return clip_text(phonetic, MAX_PHONETIC_LEN).strip()


def parse_tags(raw):
    text = _to_text(raw).strip().lower()
    return {
        token for token in _TAG_SPLIT_RE.split(text) if token in TAG_TO_LEVEL
    }


def parse_int(raw):
    text = _to_text(raw).strip()
    if not text:
        return 0
    try:
        return int(float(text))
    except (TypeError, ValueError):
        return 0


def has_cjk(text):
    return bool(_CJK_RE.search(text or ""))


# ---------------------------------------------------------------------------
# CSV loading
# ---------------------------------------------------------------------------


def _read_csv_header(path):
    try:
        with path.open("r", encoding="utf-8-sig", newline="") as handle:
            reader = csv.reader(handle)
            header = next(reader, None)
    except FileNotFoundError:
        raise BuildError("找不到 CSV 文件：" + str(path))
    except UnicodeDecodeError as exc:
        raise BuildError("CSV 不是有效的 UTF-8 文本：" + str(path)) from exc

    if not header:
        raise BuildError("CSV 为空：" + str(path))

    header = [cell.strip().lstrip("\ufeff").lower() for cell in header]
    missing = [name for name in REQUIRED_COLUMNS if name not in header]
    if missing:
        raise BuildError(
            "CSV 表头缺少必要列："
            + ", ".join(missing)
            + "。当前表头："
            + ", ".join(header)
        )
    return header


def _download_ecdict(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    errors = []
    for url in ECDICT_URLS:
        tmp_path = path.with_name(path.name + ".part")
        try:
            print("下载 ECDICT：" + url)
            request = urllib.request.Request(
                url,
                headers={
                    "User-Agent": "wordbank-builder/1.0 (ECDICT data fetcher)"
                },
            )
            total = 0
            next_report = 10 * 1024 * 1024
            with urllib.request.urlopen(request, timeout=90) as response:
                with tmp_path.open("wb") as output:
                    while True:
                        block = response.read(1024 * 1024)
                        if not block:
                            break
                        output.write(block)
                        total += len(block)
                        if total >= next_report:
                            print(
                                "  ... %.1f MB" % (total / (1024.0 * 1024.0))
                            )
                            next_report += 10 * 1024 * 1024

            if total < 1_000_000:
                raise BuildError("下载文件过小：%d 字节" % total)

            _read_csv_header(tmp_path)
            os.replace(str(tmp_path), str(path))
            print("下载完成：%d 字节" % total)
            return url
        except Exception as exc:  # noqa: BLE001 - try the next mirror
            errors.append(url + " -> " + str(exc))
            try:
                if tmp_path.exists():
                    tmp_path.unlink()
            except OSError:
                pass

    raise BuildError(
        "无法下载 ECDICT CSV。请手动下载：\n  "
        + ECDICT_URLS[0]
        + "\n并保存为："
        + str(path)
        + "\n各镜像错误：\n  "
        + "\n  ".join(errors)
    )


def ensure_csv(path, refresh, allow_download):
    if path.exists() and not refresh:
        _read_csv_header(path)
        print("使用已有 CSV：" + str(path))
        return

    if refresh:
        if not allow_download:
            raise BuildError("--refresh 与 --no-download 不能同时使用。")
        try:
            _download_ecdict(path)
        except BuildError:
            if not path.exists():
                raise
            print("警告：重新下载失败，继续使用已有的 CSV。", file=sys.stderr)
        _read_csv_header(path)
        return

    if not path.exists():
        if not allow_download:
            raise BuildError(
                "CSV 不存在：" + str(path) + "\n请先下载：\n  " + ECDICT_URLS[0]
            )
        _download_ecdict(path)

    _read_csv_header(path)
    print("使用 CSV：" + str(path))


def _cell(row, index):
    if index is None or index >= len(row):
        return ""
    return row[index]


# ---------------------------------------------------------------------------
# Entry parsing and merging
# ---------------------------------------------------------------------------


def _entry_quality(rec):
    return (
        1 if has_cjk(rec["t"]) else 0,
        len(rec["t"]),
        rec["collins"],
        rec["oxford"],
        len(rec["tags"]),
        1 if rec["rank"] is not None else 0,
    )


def merge_entries(old, new):
    """Merge two rows with the same normalised headword."""
    all_tags = old["tags"] | new["tags"]
    if _entry_quality(new) > _entry_quality(old):
        chosen, other = new, old
    else:
        chosen, other = old, new

    merged = dict(chosen)
    merged["tags"] = all_tags
    for key in ("p", "d", "ex"):
        if not merged[key] and other[key]:
            merged[key] = other[key]
    if other["rank"] is not None:
        if merged["rank"] is None or other["rank"] < merged["rank"]:
            merged["rank"] = other["rank"]
    merged["bnc"] = merged["bnc"] or other["bnc"]
    merged["frq"] = merged["frq"] or other["frq"]
    merged["collins"] = max(merged["collins"], other["collins"])
    merged["oxford"] = max(merged["oxford"], other["oxford"])
    return merged


def build_entries(csv_path, counters):
    header = _read_csv_header(csv_path)
    index = {name: pos for pos, name in enumerate(header)}
    i_word = index["word"]
    i_phonetic = index["phonetic"]
    i_definition = index["definition"]
    i_translation = index["translation"]
    i_collins = index["collins"]
    i_oxford = index["oxford"]
    i_tag = index["tag"]
    i_bnc = index["bnc"]
    i_frq = index["frq"]
    i_exchange = index["exchange"]

    entries = {}
    with csv_path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.reader(handle)
        next(reader, None)  # header
        for row in reader:
            counters["rowsRead"] += 1
            if counters["rowsRead"] % 200000 == 0:
                print("  ... %s 行" % format(counters["rowsRead"], ","))

            tags = parse_tags(_cell(row, i_tag))
            if not tags:
                counters["noTargetTagRows"] += 1
                continue
            counters["taggedRows"] += 1

            word = normalize_word(_cell(row, i_word))
            if not word or len(word) > MAX_WORD_LEN or not _WORD_RE.match(word):
                counters["invalidWordRows"] += 1
                continue
            counters["validCandidateRows"] += 1

            translation = clean_lines(_cell(row, i_translation), "；")
            translation = clip_text(translation, MAX_TRANSLATION_LEN)
            definition = clean_lines(_cell(row, i_definition), "; ")
            definition = clip_text(definition, MAX_DEFINITION_LEN)
            exchange = clean_lines(_cell(row, i_exchange), "/")
            exchange = clip_text(exchange, MAX_EXCHANGE_LEN)
            phonetic = clean_phonetic(_cell(row, i_phonetic))

            collins = parse_int(_cell(row, i_collins))
            collins = max(0, min(5, collins))
            oxford = 1 if parse_int(_cell(row, i_oxford)) > 0 else 0
            bnc = max(0, parse_int(_cell(row, i_bnc)))
            frq = max(0, parse_int(_cell(row, i_frq)))
            ranks = [value for value in (bnc, frq) if value > 0]
            rank = min(ranks) if ranks else None

            rec = {
                "w": word,
                "p": phonetic,
                "t": translation,
                "d": definition,
                "ex": exchange,
                "tags": tags,
                "rank": rank,
                "bnc": bnc,
                "frq": frq,
                "collins": collins,
                "oxford": oxford,
            }
            previous = entries.get(word)
            if previous is None:
                entries[word] = rec
            else:
                entries[word] = merge_entries(previous, rec)

    return entries


def is_primary_candidate(rec, args):
    """ECDICT has no primary tag; infer one from zk + frequency/core markers."""
    if "zk" not in rec["tags"]:
        return False
    rank = rec["rank"]
    if rank is None or rank > args.primary_max_rank:
        return False
    if len(rec["w"]) > PRIMARY_MAX_WORD_LEN:
        return False
    if rank <= args.primary_always_rank:
        return True
    if rec["oxford"] > 0:
        return True
    if rec["collins"] >= args.primary_min_collins:
        return True
    return False


def apply_levels_and_filter(entries, args, counters):
    kept = []
    for rec in entries.values():
        level_ids = {
            TAG_TO_LEVEL[tag] for tag in rec["tags"] if tag in TAG_TO_LEVEL
        }
        if is_primary_candidate(rec, args):
            level_ids.add("primary")

        if not has_cjk(rec["t"]):
            counters["noChineseEntries"] += 1
            continue
        if not level_ids:
            counters["noLevelEntries"] += 1
            continue

        rec["levels"] = level_ids
        kept.append(rec)

    kept.sort(
        key=lambda rec: (rec["rank"] is None, rec["rank"] or 0, rec["w"])
    )
    counters["uniqueCandidateEntries"] = len(entries)
    counters["duplicateRowsMerged"] = (
        counters["validCandidateRows"] - len(entries)
    )
    counters["keptWords"] = len(kept)
    return kept


# ---------------------------------------------------------------------------
# Output models
# ---------------------------------------------------------------------------


def build_levels_payload(kept):
    payload = []
    for level in LEVELS:
        words = [
            rec["w"] for rec in kept if level["id"] in rec["levels"]
        ]
        item = {
            "id": level["id"],
            "name": level["name"],
            "nameEn": level["nameEn"],
            "ecdictTag": level["ecdictTag"],
            "source": level["source"],
            "count": len(words),
            "examples": words[:5],
        }
        payload.append(item)
    return payload


def make_meta(
    generated_at,
    total_words,
    sharded,
    parts,
    include_definition,
    include_exchange,
    backup=False,
):
    optional = []
    if include_definition:
        optional.append("d")
    if include_exchange:
        optional.append("ex")

    meta = {
        "schema": 1,
        "name": "English-Chinese Word Bank",
        "description": "Offline English-Chinese vocabulary bank for a word game.",
        "generatedAt": generated_at,
        "source": {
            "name": "ECDICT",
            "url": ECDICT_REPO,
            "license": "MIT",
        },
        "totalWords": total_words,
        "sharded": sharded,
        "parts": parts,
        "optionalFieldsIncluded": optional,
        "fields": FIELD_DOCS,
    }
    if backup:
        meta["backup"] = True
    return meta


def to_public(rec, include_definition, include_exchange):
    item = {
        "w": rec["w"],
        "p": rec["p"],
        "t": rec["t"],
        "lv": [
            level["id"] for level in LEVELS if level["id"] in rec["levels"]
        ],
        "fr": rec["rank"],
    }
    if include_definition and rec["d"]:
        item["d"] = rec["d"]
    if include_exchange and rec["ex"]:
        item["ex"] = rec["ex"]
    if rec["collins"]:
        item["col"] = rec["collins"]
    if rec["oxford"]:
        item["ox"] = rec["oxford"]
    return item


# ---------------------------------------------------------------------------
# JS rendering
# ---------------------------------------------------------------------------

JS_HEADER = """/*!
 * English-Chinese word bank: window.WORD_BANK
 * Source: ECDICT (https://github.com/skywind3000/ECDICT), MIT License.
 * Generated by build_wordbank.py; see README.md and ATTRIBUTION.md.
 */
"""

JS_SHARD_HEADER = """/*!
 * English-Chinese word bank shard. Load wordbank.js first.
 * Source: ECDICT (https://github.com/skywind3000/ECDICT), MIT License.
 */
"""


def js_json(value):
    text = json.dumps(
        value, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    )
    text = text.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    # Safe if somebody inlines the file into an HTML <script> element.
    text = text.replace("</", "<\\/")
    return text


def render_core(data):
    return (
        JS_HEADER
        + 'if (typeof window === "undefined") {\n'
        + "  globalThis.window = globalThis;\n"
        + "}\n"
        + "window.WORD_BANK = "
        + js_json(data)
        + ";\n"
        + 'if (typeof module !== "undefined" && module && module.exports) {\n'
        + "  module.exports = window.WORD_BANK;\n"
        + "}\n"
    )


def render_shard(chunk):
    return (
        JS_SHARD_HEADER
        + "(function (root) {\n"
        + '  "use strict";\n'
        + '  var bank = (typeof window !== "undefined" && window.WORD_BANK) || root.WORD_BANK;\n'
        + "  if (!bank || !Array.isArray(bank.words)) {\n"
        + '    throw new Error("Load wordbank.js before loading any shard");\n'
        + "  }\n"
        + "  var chunk = "
        + js_json(chunk)
        + ";\n"
        + "  for (var i = 0; i < chunk.length; i++) {\n"
        + "    bank.words.push(chunk[i]);\n"
        + "  }\n"
        + '})(typeof globalThis !== "undefined" ? globalThis : this);\n'
    )


def make_all_in_one(kept, levels_payload, include_definition, include_exchange, generated_at):
    entries = [
        to_public(rec, include_definition, include_exchange) for rec in kept
    ]
    meta = make_meta(
        generated_at,
        len(kept),
        False,
        ["wordbank.js"],
        include_definition,
        include_exchange,
    )
    data = {"meta": meta, "levels": levels_payload, "words": entries}
    return data, render_core(data)


def make_backup(kept, levels_payload, include_definition, include_exchange, generated_at):
    entries = [
        to_public(rec, include_definition, include_exchange) for rec in kept
    ]
    meta = make_meta(
        generated_at,
        len(kept),
        False,
        ["wordbank.json"],
        include_definition,
        include_exchange,
        backup=True,
    )
    return {"meta": meta, "levels": levels_payload, "words": entries}


def _entry_byte_size(item):
    encoded = json.dumps(
        item, ensure_ascii=False, separators=(",", ":")
    ).encode("utf-8")
    return len(encoded) + 1


def split_entries(entries, sizes, first_budget, other_budget):
    chunks = []
    current = []
    current_size = 0
    for item, size in zip(entries, sizes):
        budget = first_budget if not chunks else other_budget
        if current and current_size + size > budget:
            chunks.append(current)
            current = []
            current_size = 0
            budget = first_budget if not chunks else other_budget
        current.append(item)
        current_size += size
    if current:
        chunks.append(current)
    return chunks


def build_sharded_outputs(kept, levels_payload, generated_at, max_bytes):
    entries = [to_public(rec, False, False) for rec in kept]
    sizes = [_entry_byte_size(item) for item in entries]
    first_budget = max(1, max_bytes - 64_000)
    other_budget = max(1, max_bytes - 16_000)
    last_problem = ""

    for _attempt in range(16):
        chunks = split_entries(entries, sizes, first_budget, other_budget)
        total_parts = len(chunks)
        width = max(2, len(str(total_parts)))
        parts = ["wordbank.js"]
        for number in range(2, total_parts + 1):
            parts.append(
                "wordbank.part" + str(number).zfill(width) + ".js"
            )

        meta = make_meta(
            generated_at,
            len(entries),
            True,
            parts,
            False,
            False,
        )
        core_data = {
            "meta": meta,
            "levels": levels_payload,
            "words": chunks[0],
        }
        core_text = render_core(core_data)
        shard_texts = [render_shard(chunk) for chunk in chunks[1:]]

        core_size = len(core_text.encode("utf-8"))
        shard_sizes = [len(text.encode("utf-8")) for text in shard_texts]
        max_shard = max(shard_sizes) if shard_sizes else 0

        if core_size <= max_bytes and max_shard <= max_bytes:
            return {
                "parts": parts,
                "core_text": core_text,
                "shard_texts": shard_texts,
                "include_definition": False,
                "include_exchange": False,
                "sharded": True,
                "total_parts": total_parts,
            }

        if core_size > max_bytes:
            first_budget = max(
                1, first_budget - (core_size - max_bytes) - 2048
            )
            last_problem = "core %d > %d" % (core_size, max_bytes)
        if max_shard > max_bytes:
            other_budget = max(
                1, other_budget - (max_shard - max_bytes) - 2048
            )
            last_problem = "shard %d > %d" % (max_shard, max_bytes)

    raise BuildError(
        "无法在 --max-bytes=%d 的限制内分片（%s）。请增大 --max-bytes。"
        % (max_bytes, last_problem)
    )


# ---------------------------------------------------------------------------
# File helpers
# ---------------------------------------------------------------------------


def write_utf8(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_name(path.name + ".tmp")
    with tmp_path.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write(text)
    os.replace(str(tmp_path), str(path))


def sha256_file(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while True:
            block = handle.read(1024 * 1024)
            if not block:
                break
            digest.update(block)
    return digest.hexdigest()


def display_path(path, base):
    try:
        return str(path.resolve().relative_to(base.resolve()))
    except ValueError:
        return str(path)


def cleanup_stale_shards(out_dir, keep_names):
    for path in sorted(out_dir.glob("wordbank.part*.js")):
        if path.name not in keep_names:
            path.unlink()


def human_size(byte_count):
    return "{:,} 字节（{:.2f} MB）".format(
        byte_count, byte_count / (1024.0 * 1024.0)
    )


# ---------------------------------------------------------------------------
# README.md and ATTRIBUTION.md
# ---------------------------------------------------------------------------


def render_readme(stats):
    levels = stats["levels"]
    fmt = stats["format"]
    quality = stats["quality"]
    source = stats["source"]
    files = stats["files"]
    parts = fmt["parts"]
    optional = fmt["optionalFieldsIncluded"]
    primary = stats["primaryDerivation"]
    params = primary["params"]

    lines = []
    add = lines.append

    add("# 英语单词学习游戏 · 英汉词库数据")
    add("")
    add(
        "本目录由 `build_wordbank.py` 从开源项目 **ECDICT** 生成，"
        "提供可直接在 `file://` 下加载的静态词库。"
    )
    add("")
    add("## 本次构建")
    add("")
    add("- 生成时间（UTC+8）：`" + stats["generatedAt"] + "`")
    add("- 总词数：**" + format(stats["totalWords"], ",") + "**")
    add("- 学段数：" + str(len(levels)))

    if fmt["sharded"]:
        mode_text = (
            "分片加载：`wordbank.js` + "
            + str(len(parts) - 1)
            + " 个分片，共 "
            + str(len(parts))
            + " 个 JS 文件"
        )
    else:
        mode_text = "单文件加载：只需 `wordbank.js`"
    add("- 体积模式：" + mode_text)
    add("- 单个 JS 文件上限：" + human_size(fmt["maxBytesPerJsFile"]))

    if optional == ["d", "ex"]:
        optional_text = "d、ex 均包含"
    elif optional == ["ex"]:
        optional_text = "仅包含 ex；d 因体积限制省略"
    elif optional == ["d"]:
        optional_text = "仅包含 d；ex 因体积限制省略"
    elif not optional:
        optional_text = "d、ex 均因体积限制省略"
    else:
        optional_text = "包含：" + "、".join(optional)
    add("- 可选字段（d / ex）：" + optional_text)
    add("- 数据源：ECDICT（MIT License），详见 [ATTRIBUTION.md](ATTRIBUTION.md)")
    add("")

    js_names = [name for name in files if name.endswith(".js")]
    js_total = sum(files[name]["bytes"] for name in js_names)
    add("### 输出文件")
    add("")
    add("| 文件 | 大小 | SHA-256（前 16 位） |")
    add("| --- | ---: | --- |")
    for name, info in files.items():
        add(
            "| `"
            + name
            + "` | "
            + format(info["bytes"], ",")
            + " 字节 | `"
            + info["sha256"][:16]
            + "` |"
        )
    add("")
    add("- JS 文件合计：" + human_size(js_total))
    add("- `wordbank.json` 是同一份数据的 JSON 备份；用于工具检查，不建议在 `file://` 网页里用 fetch 加载。")
    add("- `stats.json`：机器可读的学段统计、清洗计数、示例词条。")
    add("- `build_wordbank.py`：可重复生成脚本；`selftest.mjs`：Node 校验脚本。")
    add("- `raw/ecdict.csv`：原始 ECDICT 数据（若本目录中存在）。")
    add("")

    add("## 学段与词数")
    add("")
    add("| id | 学段 | 词数 | 来源 |")
    add("| --- | --- | ---: | --- |")
    for level in levels:
        add(
            "| `"
            + level["id"]
            + "` | "
            + level["name"]
            + " | "
            + format(level["count"], ",")
            + " | "
            + level["source"]
            + " |"
        )
    add("")
    add("各学段示例（按词频排序后的前几个词）：")
    add("")
    for level in levels:
        add(
            "- `"
            + level["id"]
            + "`: "
            + ", ".join("`" + word + "`" for word in level["examples"])
        )
    add("")

    add("### 示例词条")
    add("")
    if stats["sampleEntries"]:
        for sample in stats["sampleEntries"]:
            add("```json")
            add(json.dumps(sample, ensure_ascii=False, indent=2))
            add("```")
            add("")
    else:
        add("未找到预设示例词（abandon、ambition、achieve）。")
        add("")

    add("## 加载方式（file:// 可用）")
    add("")
    if fmt["sharded"]:
        add(
            "**必须按顺序加载**：先 `wordbank.js`，再依次加载所有分片；"
            "分片会向 `WORD_BANK.words` 追加词条。`WORD_BANK.meta.parts` 也给出了完整顺序。"
        )
    else:
        add("只需加载 `wordbank.js`；它会设置 `window.WORD_BANK`。")
    add("")
    add("```html")
    for part in parts:
        add('<script src="' + part + '"></script>')
    add("```")
    add("")
    add("```js")
    add("const bank = window.WORD_BANK;")
    add("console.log(bank.words.length, bank.levels);")
    add("```")
    add("")
    add("在 Node 中（CommonJS）也可以直接 `require`，返回 `WORD_BANK` 对象：")
    add("")
    add("```js")
    add("const wb = require('./wordbank.js');")
    for part in parts[1:]:
        add("require('./" + part + "');")
    add("console.log(wb.words.length);")
    add("```")
    add("")
    add(
        "分片在 Node 中同样必须按顺序 require；模块缓存保证它们共享同一个对象。"
        "在浏览器里建议把本段脚本放在页面底部，或确保加载完成后再读取 `window.WORD_BANK`。"
    )
    add("")

    add("## 数据格式")
    add("")
    add("顶层结构：")
    add("")
    add("```js")
    add("{")
    add('  meta: { schema, generatedAt, source, totalWords, sharded, parts, optionalFieldsIncluded, fields },')
    add('  levels: [{ id, name, nameEn, ecdictTag, source, count, examples }],')
    add('  words: [{ w, p, t, lv, fr, d?, ex?, col?, ox? }]')
    add("}")
    add("```")
    add("")
    add("`words` 是数组，字段定义：")
    add("")
    add("| 字段 | 类型 | 说明 |")
    add("| --- | --- | --- |")
    for key, description in fmt["fields"].items():
        add("| `" + key + "` | " + key_type(key) + " | " + description + " |")
    add("")
    add("补充说明：")
    add("")
    add("- `lv` 使用 `levels[].id`，顺序与 `levels` 数组一致；一个词可同时属于多个学段。")
    add("- `fr` 取 ECDICT 的 `bnc` 与 `frq` 中较小的非零值；二者都没有时为 `null`。")
    add("- `ex` 是 ECDICT `exchange` 字段的原值，例如 `d:perceived/p:perceived/3:perceives/i:perceiving`。")
    add("- `col` 为 1-5 的柯林斯星级；`ox` 为 1 表示牛津核心词；为 0 时省略字段。")
    add("- `p` 已去掉外层 `/.../` 或 `[...]` 包裹；无音标时为空字符串。")
    add("")

    add("### 词序")
    add("")
    add(
        "`words` 按 `fr` 升序排列（无词频的排在最后），同词频按 `w` 字母升序；"
        "分片是按这个顺序连续切分的，依次拼接后仍保持该顺序。"
    )
    add("")

    add("## 小学（primary）词表说明")
    add("")
    add("ECDICT 没有 `primary` 学段标签，本词库的 primary 是从带 `zk` 标签的词中启发式推断的：")
    add("")
    add("- 必须有 ECDICT 的 `zk` 标签；")
    add("- `fr` 非空，且 `fr <= " + str(params["primaryMaxRank"]) + "`；")
    add("- 单词长度不超过 " + str(params["primaryMaxWordLength"]) + " 个字符；")
    add(
        "- 且满足以下任一条件：`fr <= "
        + str(params["primaryAlwaysRank"])
        + "`，或 `ox == 1`，或 `col >= "
        + str(params["primaryMinCollins"])
        + "`。"
    )
    add("")
    add(
        "这是启发式规则，不是官方小学教材大纲，可能多收（例如较难的抽象词）或漏收"
        "（未打 zk 标签的小学常用词）。要调整，可修改命令行参数 `--primary-max-rank`、"
        "`--primary-always-rank`、`--primary-min-collins` 后重建。新增词表时请注明来源与许可。"
    )
    add("")

    add("## 清洗与统计")
    add("")
    add("处理规则：")
    add("")
    add("- 去掉 HTML 标签与多余空白，解码 HTML 实体；")
    add("- 把真实的换行和字面量 `\\n` / `\\r\\n` 转义都转成换行，再合并成单行；")
    add("- 去掉 Unicode 控制字符、零宽字符；合并重复行；")
    add("- 中文释义最多 " + str(MAX_TRANSLATION_LEN) + " 字符，英文释义 " + str(MAX_DEFINITION_LEN) + " 字符，exchange " + str(MAX_EXCHANGE_LEN) + " 字符，音标 " + str(MAX_PHONETIC_LEN) + " 字符，超出时截断并加省略号；")
    add("- 单词转小写、NFKC 归一化；只保留 ASCII 字母以及连字符/撇号组成的词；过滤多词短语、非英语词和超长词（最长 " + str(MAX_WORD_LEN) + " 字符）；")
    add("- 按小写形式合并重复词头：合并学段标签，优先保留有中文释义且信息更多的版本，补齐缺失字段；")
    add("- 丢弃没有中文释义的词条；")
    add("- 没有目标标签的词不进入词库。")
    add("")
    add("| 清洗/统计项 | 数量 |")
    add("| --- | ---: |")
    add("| 读取数据行数 | " + format(quality["rowsRead"], ",") + " |")
    add("| 带目标学段标签的行 | " + format(quality["taggedRows"], ",") + " |")
    add("| 带标签但单词非法（短语/非 ASCII/过长等）的行 | " + format(quality["invalidWordRows"], ",") + " |")
    add("| 合法候选行 | " + format(quality["validCandidateRows"], ",") + " |")
    add("| 去重后的候选词头 | " + format(quality["uniqueCandidateHeadwords"], ",") + " |")
    add("| 合并的重复行 | " + format(quality["duplicateRowsMerged"], ",") + " |")
    add("| 无中文释义、已丢弃的候选词 | " + format(quality["droppedNoChinese"], ",") + " |")
    add("| 保留词条 | " + format(quality["keptWords"], ",") + " |")
    add("| 保留词条中无中文释义的 | 0（构建时全部过滤；`selftest.mjs` 会复核） |")
    add("")
    add(
        "因为过滤了多词短语，`ice cream`、`look forward to` 这类词组不在词库中，"
        "纯字母单词与少量带连字符/撇号的词保留。"
    )
    add("")

    add("## 重建方式")
    add("")
    add("```bash")
    add("cd /sdcard/works/word-game/data")
    add("python3 build_wordbank.py")
    add("node selftest.mjs")
    add("```")
    add("")
    add("脚本默认读取 `raw/ecdict.csv`；如果不存在会尝试下载：")
    add("")
    add("- " + ECDICT_URLS[0])
    add("- " + ECDICT_URLS[1])
    add("- " + ECDICT_URLS[2])
    add("")
    add("常用参数：")
    add("")
    add("| 参数 | 默认 | 说明 |")
    add("| --- | --- | --- |")
    add("| `--csv PATH` | `raw/ecdict.csv` | 指定 ECDICT CSV 路径 |")
    add("| `--out-dir DIR` | 脚本目录 | 输出目录 |")
    add("| `--max-bytes N` | `12000000` | 单个 JS 文件的上限；超过则先省略可选字段，再分片 |")
    add("| `--no-download` | 关 | CSV 不存在时不联网下载 |")
    add("| `--refresh` | 关 | 强制重新下载 CSV（失败时回退到已有文件） |")
    add("| `--primary-max-rank N` | 6000 | primary 推断的词频上限 |")
    add("| `--primary-always-rank N` | 1200 | 不超过该词频的 zk 词直接进 primary |")
    add("| `--primary-min-collins N` | 2 | 词频超过 always-rank 时需要的最小柯林斯星级（ox=1 也算核心词） |")
    add("")
    add("数据源的字段与许可见 [ATTRIBUTION.md](ATTRIBUTION.md)。")
    add("")

    add("## 易混词 / 干扰项")
    add("")
    add(
        "本版本没有预生成易混词索引，以减少体积并避免额外第三方数据。前端可以直接按拼写相似度"
        "（Levenshtein 编辑距离）计算干扰项；按学段过滤 `lv`、用 `fr` 优先选同频段词即可。"
        "例如："
    )
    add("")
    add("```js")
    add("function levenshtein(a, b) {")
    add("  const row = Array.from({ length: b.length + 1 }, (_, i) => i);")
    add("  for (let i = 1; i <= a.length; i++) {")
    add("    let diag = row[0];")
    add("    row[0] = i;")
    add("    for (let j = 1; j <= b.length; j++) {")
    add("      const up = row[j];")
    add("      const cost = a[i - 1] === b[j - 1] ? 0 : 1;")
    add("      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diag + cost);")
    add("      diag = up;")
    add("    }")
    add("  }")
    add("  return row[b.length];")
    add("}")
    add("")
    add("function similarWords(word, allWords, limit = 8) {")
    add("  const maxDistance = Math.max(1, Math.min(3, Math.floor(word.length / 3)));")
    add("  return allWords")
    add("    .filter((item) => item.w !== word && Math.abs(item.w.length - word.length) <= 1)")
    add("    .map((item) => [item.w, levenshtein(word, item.w)])")
    add("    .filter(([, distance]) => distance <= maxDistance)")
    add("    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))")
    add("    .slice(0, limit)")
    add("    .map(([candidate]) => candidate);")
    add("}")
    add("```")
    add("")
    add("对每个目标词计算一次并缓存结果；全量词表较大时，先用同 `lv`、长度差不超过 1 的条件缩小范围。")
    add("")

    add("## 已知限制")
    add("")
    add("- 小学（primary）词表是推断结果，不是官方教材大纲，也没有独立的小学词表来源。")
    add("- 词库只收录带 ECDICT 目标标签的词；ECDICT 未打标签的常用词（尤其小学具体名词）可能缺失。")
    add("- 多词短语、含数字的词、非 ASCII 词头和非英语词被过滤；缩写与大小写合并可能造成少量歧义。")
    add("- 中文释义按行合并后截断到 " + str(MAX_TRANSLATION_LEN) + " 字符，部分义项会丢失；英文释义、词形变化同理。")
    add("- ECDICT 的词频、标签、柯林斯/牛津标记本身可能有噪声或过时信息；本脚本未人工校对。")
    add("- 当前构建的可选字段：`" + ("、".join(optional) if optional else "无") + "`；若被省略，前端需按存在性判断。")
    add("- `wordbank.json` 仅供备份/工具使用，`file://` 页面不能直接用 fetch 读取它。")
    add("- 未包含音频、例句、中文词性独立字段，也未预计算易混词。")
    add("")

    add("## 来源与许可")
    add("")
    add("- 词条数据：**ECDICT** — " + source["repository"])
    add("- 下载地址：" + source["downloadUrl"])
    add("- 本目录的 CSV：" + source["csv"]["path"] + "，" + format(source["csv"]["bytes"], ",") + " 字节，SHA-256 `" + source["csv"]["sha256"] + "`")
    add("- 许可：MIT License（Copyright (c) 2025 Linwei）。完整声明见 [ATTRIBUTION.md](ATTRIBUTION.md)。")
    add("- 本词库是对 ECDICT 的衍生加工（清洗、合并、截断、推断 primary 学段、重排/分片），不是 ECDICT 官方发布。")
    add("- 未使用其他第三方词表。")
    add("")

    return "\n".join(lines) + "\n"


def key_type(key):
    if key == "lv":
        return "string[]"
    if key == "fr":
        return "number | null"
    if key in ("col", "ox"):
        return "number?"
    if key in ("d", "ex"):
        return "string?"
    return "string"


def render_attribution(stats):
    source = stats["source"]
    csv_info = source["csv"]
    lines = []
    add = lines.append

    add("# Attribution and License / 来源与许可")
    add("")
    add("## ECDICT")
    add("")
    add("- Project: **ECDICT** — " + source["repository"])
    add("- Author / copyright holder: per LICENSE, Copyright (c) 2025 Linwei")
    add("- License: **MIT License**")
    add("- License file: " + source["licenseUrl"])
    add("- Data file used: " + csv_info["path"] + " (" + format(csv_info["bytes"], ",") + " bytes)")
    add("- SHA-256 of the CSV used: `" + csv_info["sha256"] + "`")
    add("- CSV access/build time (UTC+8): " + stats["generatedAt"])
    add("")
    add("The word data in this directory is derived from ECDICT. Modifications made by this build:")
    add("")
    add("- selected a subset of columns (word, phonetic, definition, translation, collins, oxford, tag, bnc, frq, exchange);")
    add("- stripped HTML tags/entities and control characters, decoded literal newline escapes, joined and de-duplicated lines;")
    add("- truncated translations/definitions/phonetics/exchange strings;")
    add("- lower-cased and NFKC-normalised headwords, filtered multi-word/non-ASCII entries, merged duplicate headwords and tags;")
    add("- dropped entries without a Chinese translation;")
    add("- inferred the `primary` school level from ECDICT `zk`-tagged words using frequency and core-word markers (ECDICT has no primary tag);")
    add("- reordered words, added metadata, and split large outputs into JS shards when needed.");
    add("")
    add("These generated files remain under the MIT License. The original copyright notice and permission notice are reproduced below.")
    add("")
    add("No other third-party word lists are included in this data directory. The `primary` level is a heuristic derived from ECDICT, not from a separate primary-school syllabus.")
    add("")
    add("## MIT License")
    add("")
    add("```text")
    add("MIT License")
    add("")
    add("Copyright (c) 2025 Linwei")
    add("")
    add("Permission is hereby granted, free of charge, to any person obtaining a copy")
    add("of this software and associated documentation files (the \"Software\"), to deal")
    add("in the Software without restriction, including without limitation the rights")
    add("to use, copy, modify, merge, publish, distribute, sublicense, and/or sell")
    add("copies of the Software, and to permit persons to whom the Software is")
    add("furnished to do so, subject to the following conditions:")
    add("")
    add("The above copyright notice and this permission notice shall be included in all")
    add("copies or substantial portions of the Software.")
    add("")
    add("THE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR")
    add("IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,")
    add("FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE")
    add("AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER")
    add("LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,")
    add("OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE")
    add("SOFTWARE.")
    add("```")
    add("")
    add("The above license text was transcribed from the ECDICT master LICENSE file (SHA-256 of the repository file is tracked by GitHub). If the upstream project updates its license, re-check " + source["licenseUrl"] + ".")
    add("")

    return "\n".join(lines) + "\n"


# ---------------------------------------------------------------------------
# Driver
# ---------------------------------------------------------------------------


def parse_args(argv=None):
    parser = argparse.ArgumentParser(
        description="Build the static English-Chinese word bank from ECDICT."
    )
    parser.add_argument(
        "--csv",
        default=str(DEFAULT_CSV),
        help="ECDICT CSV path (default: raw/ecdict.csv next to this script)",
    )
    parser.add_argument(
        "--out-dir",
        default=str(SCRIPT_DIR),
        help="Directory for generated files (default: script directory)",
    )
    parser.add_argument(
        "--max-bytes",
        type=int,
        default=DEFAULT_MAX_BYTES,
        help="Maximum size of each generated JS file (default: 12000000)",
    )
    parser.add_argument(
        "--primary-max-rank",
        type=int,
        default=6000,
        help="Primary level: maximum frequency rank (default: 6000)",
    )
    parser.add_argument(
        "--primary-always-rank",
        type=int,
        default=1200,
        help="Primary level: zk words up to this rank need no core-word marker (default: 1200)",
    )
    parser.add_argument(
        "--primary-min-collins",
        type=int,
        default=2,
        help="Primary level: minimum Collins stars above the always-rank (default: 2)",
    )
    parser.add_argument(
        "--no-download",
        action="store_true",
        help="Do not download the CSV if it is missing",
    )
    parser.add_argument(
        "--refresh",
        action="store_true",
        help="Re-download the CSV even if it already exists",
    )
    return parser.parse_args(argv)


def run(args):
    if args.max_bytes <= 0:
        raise BuildError("--max-bytes 必须是正整数。")

    csv_path = Path(args.csv).expanduser()
    out_dir = Path(args.out_dir).expanduser()
    generated_at = datetime.now(CN_TZ).replace(microsecond=0).isoformat()

    ensure_csv(csv_path, args.refresh, not args.no_download)
    csv_bytes = csv_path.stat().st_size
    csv_sha256 = sha256_file(csv_path)
    print(
        "CSV：%s（%s 字节，SHA-256 %s...）"
        % (str(csv_path), format(csv_bytes, ","), csv_sha256[:16])
    )

    counters = {
        "rowsRead": 0,
        "taggedRows": 0,
        "noTargetTagRows": 0,
        "invalidWordRows": 0,
        "validCandidateRows": 0,
        "uniqueCandidateEntries": 0,
        "duplicateRowsMerged": 0,
        "noChineseEntries": 0,
        "noLevelEntries": 0,
        "keptWords": 0,
    }

    print("读取并清洗 ECDICT ...")
    entries = build_entries(csv_path, counters)
    print(
        "  候选词头 %s，非法单词行 %s，无中文释义词头 %s"
        % (
            format(len(entries), ","),
            format(counters["invalidWordRows"], ","),
            format(counters["noChineseEntries"], ","),
        )
    )
    kept = apply_levels_and_filter(entries, args, counters)
    if not kept:
        raise BuildError("没有留下可用词条：请检查 CSV 的 tag/translation 列。")
    del entries

    levels_payload = build_levels_payload(kept)
    out_dir.mkdir(parents=True, exist_ok=True)

    # 1) Try a single wordbank.js with optional fields, then progressively
    #    drop the biggest optional fields.
    selected = None
    for include_definition, include_exchange in (
        (True, True),
        (False, True),
        (False, False),
    ):
        _, candidate_text = make_all_in_one(
            kept,
            levels_payload,
            include_definition,
            include_exchange,
            generated_at,
        )
        candidate_size = len(candidate_text.encode("utf-8"))
        print(
            "  单文件尝试 d=%s ex=%s：%s 字节"
            % (
                "yes" if include_definition else "no",
                "yes" if include_exchange else "no",
                format(candidate_size, ","),
            )
        )
        if candidate_size <= args.max_bytes:
            selected = {
                "parts": ["wordbank.js"],
                "core_text": candidate_text,
                "shard_texts": [],
                "include_definition": include_definition,
                "include_exchange": include_exchange,
                "sharded": False,
            }
            break

    # 2) Still too large: omit both optional payload fields and shard.
    if selected is None:
        print("  转为分片模式（省略 d、ex）...")
        selected = build_sharded_outputs(
            kept, levels_payload, generated_at, args.max_bytes
        )
        selected["include_definition"] = False
        selected["include_exchange"] = False

    include_definition = selected["include_definition"]
    include_exchange = selected["include_exchange"]
    parts = selected["parts"]

    # Write JS files.
    part_texts = {"wordbank.js": selected["core_text"]}
    for part_name, shard_text in zip(parts[1:], selected["shard_texts"]):
        part_texts[part_name] = shard_text
    for part_name in parts:
        write_utf8(out_dir / part_name, part_texts[part_name])

    # Write standalone JSON backup.
    backup_data = make_backup(
        kept,
        levels_payload,
        include_definition,
        include_exchange,
        generated_at,
    )
    backup_text = json.dumps(
        backup_data, ensure_ascii=False, separators=(",", ":")
    )
    write_utf8(out_dir / "wordbank.json", backup_text + "\n")

    # Remove stale shard files from earlier builds.
    cleanup_stale_shards(out_dir, set(parts))

    # File sizes and hashes for the stats file.
    file_info = {}
    for part_name in parts:
        path = out_dir / part_name
        file_info[part_name] = {
            "bytes": path.stat().st_size,
            "sha256": sha256_file(path),
        }
    backup_path = out_dir / "wordbank.json"
    file_info["wordbank.json"] = {
        "bytes": backup_path.stat().st_size,
        "sha256": sha256_file(backup_path),
    }

    optional_fields = []
    if include_definition:
        optional_fields.append("d")
    if include_exchange:
        optional_fields.append("ex")

    quality = {
        "rowsRead": counters["rowsRead"],
        "taggedRows": counters["taggedRows"],
        "noTargetTagRows": counters["noTargetTagRows"],
        "invalidWordRows": counters["invalidWordRows"],
        "validCandidateRows": counters["validCandidateRows"],
        "uniqueCandidateHeadwords": counters["uniqueCandidateEntries"],
        "duplicateRowsMerged": counters["duplicateRowsMerged"],
        "droppedNoChinese": counters["noChineseEntries"],
        "droppedNoLevel": counters["noLevelEntries"],
        "keptWords": counters["keptWords"],
    }

    by_word = {rec["w"]: rec for rec in kept}
    sample_entries = []
    missing_samples = []
    for word in COMMON_WORDS:
        rec = by_word.get(word)
        if rec is None:
            missing_samples.append(word)
        else:
            sample_entries.append(
                to_public(rec, include_definition, include_exchange)
            )
    if missing_samples:
        print(
            "警告：未找到必须检查的常见词："
            + ", ".join(missing_samples),
            file=sys.stderr,
        )

    source_info = {
        "name": "ECDICT",
        "repository": ECDICT_REPO,
        "downloadUrl": ECDICT_URLS[0],
        "license": "MIT",
        "licenseUrl": ECDICT_LICENSE_URL,
        "copyright": "Copyright (c) 2025 Linwei",
        "csv": {
            "path": display_path(csv_path, SCRIPT_DIR),
            "bytes": csv_bytes,
            "sha256": csv_sha256,
        },
    }

    fmt_info = {
        "wordsContainer": "array",
        "sharded": selected["sharded"],
        "parts": parts,
        "optionalFieldsIncluded": optional_fields,
        "maxBytesPerJsFile": args.max_bytes,
        "wordOrder": "fr ascending (null last), then w ascending",
        "fields": FIELD_DOCS,
    }

    stats_doc = {
        "generatedAt": generated_at,
        "totalWords": len(kept),
        "levels": levels_payload,
        "source": source_info,
        "files": file_info,
        "format": fmt_info,
        "primaryDerivation": {
            "method": "ECDICT has no primary tag; inferred in this build from zk-tagged words.",
            "rule": (
                "Has ECDICT tag zk AND fr is present AND fr <= primaryMaxRank "
                "AND word length <= 11 AND (fr <= primaryAlwaysRank OR "
                "oxford == 1 OR collins >= primaryMinCollins)."
            ),
            "params": {
                "primaryMaxRank": args.primary_max_rank,
                "primaryAlwaysRank": args.primary_always_rank,
                "primaryMinCollins": args.primary_min_collins,
                "primaryMaxWordLength": PRIMARY_MAX_WORD_LEN,
                "frSource": "min(non-zero bnc, non-zero frq), otherwise null",
            },
        },
        "quality": quality,
        "sampleEntries": sample_entries,
    }

    write_utf8(
        out_dir / "stats.json",
        json.dumps(stats_doc, ensure_ascii=False, indent=2) + "\n",
    )
    write_utf8(out_dir / "README.md", render_readme(stats_doc))
    write_utf8(out_dir / "ATTRIBUTION.md", render_attribution(stats_doc))

    print("")
    print(
        "完成：%s 个词，%s 个学段"
        % (format(len(kept), ","), len(levels_payload))
    )
    for level in levels_payload:
        print(
            "  %-8s %s" % (level["id"], format(level["count"], ","))
        )
    for name, info in file_info.items():
        print("  %-28s %s" % (name, human_size(info["bytes"])))
    if selected["sharded"]:
        print(
            "JS 分片：请按 meta.parts 顺序加载 wordbank.js 和所有 wordbank.partNN.js。"
        )
    else:
        print("JS 模式：单文件 wordbank.js。")
    if missing_samples:
        print("注意：常见词缺失：" + ", ".join(missing_samples))
    else:
        print("常见词检查：abandon、ambition、achieve 均已收录。")
    print("下一步请运行：node selftest.mjs")
    return 0


def main(argv=None):
    args = parse_args(argv)
    try:
        return run(args)
    except BuildError as exc:
        print("ERROR: " + str(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
