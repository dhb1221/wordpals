#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成 词汇豹豹 的全学段词库 www/data/wordbank.js。

数据来源：
- ECDICT（skywind3000/ECDICT，MIT）：zk/gk/cet4/cet6/ky/toefl/ielts/gre
  标签、音标、中文释义、词频、词形变化。
- 小学词表：qwerty-learner（RealKai42/qwerty-learner）public/dicts 下的人教版等
  小学教材词表（raw/primary/*.json），并与 raw/primary_raw.txt 合并去重。

用法：python3 data/build_wordbank.py
"""
import csv
import glob
import json
import os
import re
import sys
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, 'data', 'raw')
OUT = os.path.join(ROOT, 'www', 'data', 'wordbank.js')
META = os.path.join(ROOT, 'data', 'wordbank_meta.json')

LEVELS = [
    ('primary', '小学'), ('zk', '初中'), ('gk', '高中'),
    ('cet4', '四级'), ('cet6', '六级'), ('ky', '考研'),
    ('toefl', '托福'), ('ielts', '雅思'), ('gre', 'GRE'),
]
ORDER = [x[0] for x in LEVELS]
TAG_MAP = {k: k for k in ORDER if k != 'primary'}
WORD_RE = re.compile(r"^[A-Za-z][A-Za-z'\-]*$")
CJK_RE = re.compile(r'[\u4e00-\u9fff]')
BLOCKLIST = {
    'fuck', 'fucking', 'fucked', 'shit', 'bitch', 'cunt', 'dick', 'cock',
    'pussy', 'asshole', 'bastard', 'whore', 'slut', 'damn', 'nigger',
    'nigga', 'rape', 'raped', 'rapist', 'porn', 'penis', 'vagina', 'semen',
}
EXPLICIT_ZH = re.compile(r'性交|阴茎|阴道|妓女|妓院|强奸|淫|屌|贱货|婊子')


def clean_text(s, max_lines=6, max_len=600):
    if s is None:
        return ''
    s = str(s)
    # ECDICT 的 CSV 里换行常被写成字面量 \r\n / \n 两个字符
    s = s.replace('\\r\\n', '\n').replace('\\n', '\n').replace('\\r', '\n')
    s = s.replace('\r\n', '\n').replace('\r', '\n')
    s = re.sub(r'<br\s*/?>', '\n', s, flags=re.I)
    s = re.sub(r'<[^>]*>', '', s)
    lines = []
    for ln in s.split('\n'):
        ln = re.sub(r'[ \t\u00a0]+', ' ', ln).strip()
        if ln:
            lines.append(ln)
        if len(lines) >= max_lines:
            break
    return '\n'.join(lines)[:max_len]


def clean_phone(s):
    if not s:
        return ''
    s = str(s).replace('/', '').replace('\r', ' ').replace('\n', ' ')
    return re.sub(r'\s+', ' ', s).strip().strip('/')[:80]


def load_primary():
    """返回 primary 词（小写）和教材里的备用释义/音标。"""
    primary = set()
    backup = {}
    for f in sorted(glob.glob(os.path.join(RAW, 'primary', '*.json'))):
        try:
            arr = json.load(open(f, encoding='utf-8'))
        except Exception as e:
            print('skip', os.path.basename(f), e, file=sys.stderr)
            continue
        if not isinstance(arr, list):
            continue
        for it in arr:
            if not isinstance(it, dict):
                continue
            name = str(it.get('name', '')).strip()
            if not name or not WORD_RE.match(name) or ' ' in name:
                continue
            w = name.lower()
            if len(w) < 2 or len(w) > 24:
                continue
            trans = it.get('trans') or it.get('translation') or []
            if isinstance(trans, str):
                trans = [trans]
            trans = [clean_text(x) for x in trans if str(x).strip()]
            phone = clean_phone(it.get('usphone') or it.get('ukphone') or it.get('phonetic') or '')
            if w not in backup and trans:
                backup[w] = (phone, '\n'.join(trans)[:600])
            primary.add(w)
    p = os.path.join(RAW, 'primary_raw.txt')
    if os.path.exists(p):
        for line in open(p, encoding='utf-8'):
            name = line.strip()
            if not name or not WORD_RE.match(name):
                continue
            w = name.lower()
            if len(w) >= 2:
                primary.add(w)
    return primary, backup


def main():
    primary, primary_backup = load_primary()
    print(f'primary words from lists: {len(primary)}')

    rows = {}
    tagged_rows = 0
    with open(os.path.join(RAW, 'ecdict.csv'), encoding='utf-8', newline='') as f:
        for r in csv.DictReader(f):
            w_raw = (r.get('word') or '').strip()
            if not w_raw or not WORD_RE.match(w_raw):
                continue
            w = w_raw.lower()
            if len(w) < 2 or len(w) > 24:
                continue
            tags = [TAG_MAP[x] for x in (r.get('tag') or '').split() if x in TAG_MAP]
            if not tags:
                continue
            tagged_rows += 1
            trans = clean_text(r.get('translation'))
            phone = clean_phone(r.get('phonetic'))
            if w in primary:
                if not trans and w in primary_backup:
                    trans = primary_backup[w][1]
                    phone = phone or primary_backup[w][0]
                tags.append('primary')
            if not trans and w in primary_backup:
                trans, phone2 = primary_backup[w][1], primary_backup[w][0]
                phone = phone or phone2
            if not trans or not CJK_RE.search(trans):
                continue
            if w in BLOCKLIST or EXPLICIT_ZH.search(trans):
                continue
            try:
                bnc = int(float(r.get('bnc') or 0))
            except Exception:
                bnc = 0
            try:
                frq = int(float(r.get('frq') or 0))
            except Exception:
                frq = 0
            freqs = [x for x in (bnc, frq) if x > 0]
            fr = min(freqs) if freqs else 0
            forms = clean_text(r.get('exchange'), max_lines=1, max_len=160)
            try:
                collins = int(float(r.get('collins') or 0))
            except Exception:
                collins = 0
            ox = str(r.get('oxford') or '0') in ('1', 'True', 'true')
            old = rows.get(w)
            if old is None:
                rows[w] = {
                    'w': w, 'p': phone, 't': trans, 'lv': set(tags),
                    'fr': fr, 'forms': forms, 'col': collins, 'ox': ox,
                }
            else:
                old['lv'].update(tags)
                if not old['p'] and phone:
                    old['p'] = phone
                if len(trans) > len(old['t']):
                    old['t'] = trans
                if fr and (not old['fr'] or fr < old['fr']):
                    old['fr'] = fr
                if not old['forms'] and forms:
                    old['forms'] = forms
                if collins > old['col']:
                    old['col'] = collins
                old['ox'] = old['ox'] or ox

    extra = 0
    for w in sorted(primary):
        if w in rows or w in BLOCKLIST or len(w) < 2 or w not in primary_backup:
            continue
        phone, trans = primary_backup[w]
        trans = clean_text(trans)
        if not trans or not CJK_RE.search(trans) or EXPLICIT_ZH.search(trans):
            continue
        rows[w] = {
            'w': w, 'p': phone, 't': trans, 'lv': {'primary'}, 'fr': 0,
            'forms': '', 'col': 0, 'ox': False,
        }
        extra += 1

    order_index = {k: i for i, k in enumerate(ORDER)}
    words = []
    counts = defaultdict(int)
    for w in sorted(rows):
        r = rows[w]
        lv = sorted(r['lv'], key=lambda x: order_index.get(x, 999))
        if not lv:
            continue
        for x in lv:
            counts[x] += 1
        # 小学词条把教材释义放在最前面：短释义会取第一行，避免 can→“装罐”这类歧义。
        t = r['t']
        if r['w'] in primary_backup:
            bt = clean_text(primary_backup[r['w']][1])
            if bt:
                merged = []
                for ln in (bt + '\n' + t).split('\n'):
                    ln = ln.strip()
                    if ln and ln not in merged:
                        merged.append(ln)
                t = '\n'.join(merged)[:600]
        item = {'w': r['w'], 'p': r['p'], 't': t, 'lv': ' '.join(lv), 'fr': r['fr']}
        if r['forms']:
            item['forms'] = r['forms']
        if r['ox']:
            item['ox'] = 1
        if r['col']:
            item['col'] = r['col']
        words.append(item)

    bank = {
        'version': 1,
        'source': 'ECDICT (skywind3000/ECDICT, MIT) + qwerty-learner primary word lists',
        'levels': [{'id': k, 'name': n} for k, n in LEVELS],
        'words': words,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    payload = json.dumps(bank, ensure_ascii=False, separators=(',', ':'))
    payload = payload.replace('</', '<\\/').replace('\u2028', '\\u2028').replace('\u2029', '\\u2029')
    with open(OUT, 'w', encoding='utf-8') as f:
        f.write('window.WORD_BANK = ')
        f.write(payload)
        f.write(';\n')
    meta = {
        'total': len(words),
        'tagged_ecdict_rows': tagged_rows,
        'primary_from_lists': len(primary),
        'primary_extra': extra,
        'level_counts': {k: counts[k] for k, _ in LEVELS},
        'bytes': os.path.getsize(OUT),
    }
    with open(META, 'w', encoding='utf-8') as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
    print(json.dumps(meta, ensure_ascii=False, indent=2))

    errors = []
    for it in words:
        if not it.get('w') or not it.get('t') or not it.get('lv') or not CJK_RE.search(it['t']):
            errors.append(it)
        for x in it['lv'].split():
            if x not in ORDER:
                errors.append(it)
    if errors:
        print('SELF-CHECK FAILED', len(errors), errors[:3], file=sys.stderr)
        sys.exit(1)
    print('self-check ok')


if __name__ == '__main__':
    main()
