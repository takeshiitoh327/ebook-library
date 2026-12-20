#!/usr/bin/env python3
"""從 CBETA API 下載佛經原典，轉成閱讀器用的 JSON，並對應星雲大師全集的講話章節。

CBETA 的 API 不允許瀏覽器跨網域讀取，所以在這裡先轉好存進 cbeta/ 一起發布。
經文內容保持原樣（只拿掉行號、校勘註等排版標記），並保留 CBETA 版權與版本資訊。

用法：python3 tools/fetch_cbeta.py            # 下載全部
      python3 tools/fetch_cbeta.py T2008      # 只下載指定經典（目錄 index.json 一律重建）
      python3 tools/fetch_cbeta.py --index    # 只重建 index.json
"""
import difflib
from collections import Counter
import html
import json
import math
import re
import sys
import time
import urllib.parse
import urllib.request
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'cbeta'
CBETA = 'https://cbdata.dila.edu.tw/stable/'
HY = 'https://cpintro.fgs.org.tw/api/'

# 要收錄的經典與星雲大師全集對應方式
#   ordinal：依「第幾品／分」逐品對應該書的章節
#   book：整本書的講話
#   sections：經文某一品對應整本講話（品名包含關鍵字即可）
WORKS = [
    {'id': 'T2008', 'work': 'T2008', 'hy': [{'book': 2, 'mode': 'ordinal'}]},
    {'id': 'T0235', 'work': 'T0235', 'split_by_hy': 5,
     'note': 'CBETA 原文不分段；此處依通行的昭明太子三十二分標題分段，方便對照星雲大師《金剛經講話》。',
     'hy': [{'book': 5, 'mode': 'ordinal'}, {'book': 7, 'mode': 'book'}]},
    {'id': 'T0251', 'work': 'T0251', 'hy': [{'book': 8, 'mode': 'book'}],
     'jdz': {'book': 8, 'section': '般若波羅蜜多心經', 'chapters': range(1005, 1013)}},
    {'id': 'T0262', 'work': 'T0262',
     'hy': [{'book': 18, 'mode': 'book'}, {'book': 11, 'mode': 'sections', 'match': '普門品'}],
     'jdz': {'book': 11, 'section': '觀世音菩薩普門品第二十五', 'chapters': range(2165, 2172)}},
    {'id': 'T0475', 'work': 'T0475', 'hy': [{'book': 15, 'mode': 'book'}]},
    {'id': 'T0353', 'work': 'T0353',
     'hy': [{'book': 14, 'mode': 'book'}, {'book': 14, 'mode': 'sections', 'match': '十受章'}],
     # 講話是白話解說，不直接引經文，依十受逐條指定位置
     'jdz': {'book': 14, 'section': '十受章第二', 'chapters': range(9911, 9922), 'auto': False,
             'anchors': [(9912, '世尊我從今日乃至菩提於所受戒不起犯心'), (9913, '世尊我從今日乃至菩提於諸尊長不起慢心'), (9914, '世尊我從今日乃至菩提於諸眾生不起恚心'),
                         (9915, '世尊我從今日乃至菩提於他身色及外眾具'), (9916, '世尊我從今日乃至菩提於內外法不起慳心'), (9917, '世尊我從今日乃至菩提不自為己受畜財物'),
                         (9918, '世尊我從今日乃至菩提不自為己行四攝法'), (9919, '世尊我從今日乃至菩提若見孤獨幽繫疾病'), (9920, '世尊我從今日乃至菩提若見捕養眾惡律儀'),
                         (9921, '世尊我從今日乃至菩提攝受正法終不忘失'), (None, '法主世尊現為我證')]}},
    {'id': 'T0779', 'work': 'T0779', 'hy': [{'book': 17, 'mode': 'book'}],
     'jdz': {'book': 17, 'section': 0, 'chapters': range(2047, 2057), 'auto': False,
             'anchors': [(2048, '第一覺悟'), (2049, '第二覺知'), (2050, '第三覺知'), (2051, '第四覺知'),
                         (2052, '第五覺悟'), (2053, '第六覺知'), (2054, '第七覺悟'), (2055, '第八覺知'),
                         (2056, '如此八事')]}},
    {'id': 'T0293-40', 'work': 'T0293', 'juans': [40], 'title': '大方廣佛華嚴經・普賢行願品（卷四十）',
     'hy': [{'book': 19, 'mode': 'book'}],
     'jdz': {'book': 19, 'section': 0, 'chapters': range(9841, 9852), 'auto': False,
             'anchors': [(9842, '善男子言禮敬諸佛者'), (9843, '復次善男子言稱讚如來者'), (9844, '復次善男子言廣修供養者'),
                         (9845, '復次善男子言懺除業障者'), (9846, '復次善男子言隨喜功德者'), (9847, '復次善男子言請轉法輪者'),
                         (9848, '復次善男子言請佛住世者'), (9849, '復次善男子言常隨佛學者'), (9850, '復次善男子言恒順眾生者'),
                         (9851, '復次善男子言普皆迴向者'), (None, '是為菩薩摩訶薩十種大願具足圓滿')]}},
    {'id': 'T0310-98', 'work': 'T0310', 'juans': [98], 'title': '大寶積經・妙慧童女會（卷九十八）',
     'stop_at': '恒河上優婆夷會', 'hy': [{'book': 13, 'mode': 'book'}],
     'jdz': {'book': 13, 'section': 0, 'chapters': range(2068, 2081)}},
]


def get_json(url, tries=4):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'ebook-library-build'})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except Exception:
            if i == tries - 1:
                raise
            time.sleep(2 ** i)


# ---------- 中文數字 ----------
DIGITS = {'〇': 0, '零': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9}


def cn2int(s):
    """一、十、二十五、二一（星雲書中第二十一的寫法）、百零三…"""
    if not s or any(c not in DIGITS and c not in '十百' for c in s):
        return None
    if '十' not in s and '百' not in s:  # 位值寫法：二一 = 21
        n = 0
        for c in s:
            n = n * 10 + DIGITS[c]
        return n
    n, cur = 0, 0
    for c in s:
        if c in DIGITS:
            cur = DIGITS[c]
        else:
            unit = 10 if c == '十' else 100
            n += (cur or 1) * unit
            cur = 0
    return n + cur


# ---------- 極簡 DOM ----------
VOID = {'br', 'img', 'hr', 'meta', 'link', 'input'}


class Node:
    def __init__(self, tag, attrs, parent=None):
        self.tag, self.attrs, self.parent, self.children = tag, dict(attrs), parent, []

    @property
    def cls(self):
        return set((self.attrs.get('class') or '').split())

    def text(self):
        return ''.join(c if isinstance(c, str) else c.text() for c in self.children)


class Builder(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node('root', {})
        self.cur = self.root

    def handle_starttag(self, tag, attrs):
        n = Node(tag, attrs, self.cur)
        self.cur.children.append(n)
        if tag not in VOID:
            self.cur = n

    def handle_startendtag(self, tag, attrs):
        self.cur.children.append(Node(tag, attrs, self.cur))

    def handle_endtag(self, tag):
        n = self.cur
        while n is not self.root and n.tag != tag:
            n = n.parent
        if n is not self.root:
            self.cur = n.parent

    def handle_data(self, data):
        self.cur.children.append(data)


def parse(h):
    b = Builder()
    b.feed(h)
    return b.root


def find(node, pred):
    if not isinstance(node, Node):
        return None
    if pred(node):
        return node
    for c in node.children:
        r = find(c, pred)
        if r:
            return r
    return None


# 整個拿掉（含內容）的排版與校勘標記
DROP_CLASSES = {'lb', 'lineInfo', 'facsimile', 'noteAnchor', 'footnote', 'gaijiInfo',
                'line_space', 'cbeta-linehead', 'star'}


def inline(node, lb_space=False):
    """輸出行內 HTML：只保留文字與夾注。lb_space：經題、譯者行的換行改成空格。"""
    out = []
    for c in node.children:
        if isinstance(c, str):
            out.append(html.escape(c.replace('\n', ''), quote=False))
            continue
        if lb_space and 'lb' in c.cls and out and ''.join(out).strip():
            out.append('　')
            continue
        if c.cls & DROP_CLASSES or c.tag in ('script', 'style'):
            continue
        if c.tag == 'br':
            out.append('<br>')
        elif 'inline-note' in c.cls:
            out.append('<small class="note">（' + inline(c) + '）</small>')
        elif c.tag in ('div',) and 'lg-cell' in c.cls:
            out.append('<span class="lg-cell">' + inline(c) + '</span>')
        else:
            out.append(inline(c, lb_space))
    return ''.join(out)


def blocks(body):
    """把 CBETA 的 HTML 攤平成段落清單：[(kind, level, html, text)]"""
    result = []
    loose = []

    def flush():
        h = ''.join(loose).strip()
        loose.clear()
        if h.replace('　', '').strip():
            result.append(('p', 0, h))

    def walk(node):
        for c in node.children:
            if isinstance(c, str) or (c.tag not in ('p', 'div') and not (c.cls & DROP_CLASSES)):
                if isinstance(c, str):
                    loose.append(html.escape(c.replace('\n', ''), quote=False))
                else:
                    wrapper = Node('x', {})
                    wrapper.children = [c]
                    loose.append(inline(wrapper))
                continue
            if c.cls & DROP_CLASSES:
                continue
            flush()
            cls = c.cls
            if c.tag == 'p' and 'head' in cls:
                result.append(('head', int(c.attrs.get('data-head-level') or 1), inline(c).strip()))
            elif c.tag == 'p':
                kind = 'byline' if 'byline' in cls else 'juan' if 'juan' in cls else 'p'
                h = inline(c, kind != 'p').strip('　 ')
                if h.replace('　', ''):
                    result.append((kind, 0, h))
            elif c.tag == 'div' and 'lg' in cls:
                rows = []
                for r in c.children:
                    if isinstance(r, Node) and 'lg-row' in r.cls:
                        rows.append('<div class="lg-row">' + inline(r) + '</div>')
                    elif isinstance(r, Node) and r.tag == 'p':
                        rows.append('<div class="lg-row">' + inline(r) + '</div>')
                if rows:
                    result.append(('lg', 0, '<div class="lg">' + ''.join(rows) + '</div>'))
            elif c.tag == 'div':
                walk(c)
        flush()

    walk(body)
    return result


def strip_tags(h):
    return html.unescape(re.sub(r'<[^>]+>', '', h))


def norm(s):
    """只留漢字，用來比對文字。"""
    return re.sub(r'[^\u3400-\u9fff\U00020000-\U0003ffff]', '', s)


def block_html(kind, h):
    if kind == 'lg':
        return h
    if kind == 'lgr':
        return f'<div class="lg">{h}</div>'
    if kind == 'h':
        return f'<h3 class="head">{h}</h3>'
    if kind in ('byline', 'juan'):
        return f'<p class="{kind}">{h}</p>'
    return f'<p>{h}</p>'


def notice_of(root):
    cr = find(root, lambda n: n.attrs.get('id') == 'cbeta-copyright')
    if not cr:
        raise SystemExit('找不到 CBETA 版權資訊，停止轉檔')
    lines = [re.sub(r'\s+', ' ', strip_tags(l)).strip() for l in re.split(r'<br\s*/?>', render_raw(cr))]
    return [l for l in lines if l]


def render_raw(node):
    out = []
    for c in node.children:
        if isinstance(c, str):
            out.append(html.escape(c, quote=False))
        elif c.tag == 'br':
            out.append('<br>')
        else:
            out.append(render_raw(c))
    return ''.join(out)


# ---------- 星雲大師全集 ----------
hy_cache = {}


def hy_tree(book):
    if book in hy_cache:
        return hy_cache[book]

    def walk(nodes):
        out = []
        for n in nodes:
            item = {'no': n['cpchapter_no'], 'name': n['cpchapter_name'], 'leaf': bool(n['cpchapter_iscontents'])}
            if not item['leaf']:
                item['children'] = walk(get_json(f'{HY}cpchapter/getcpchapterbychapter/{item["no"]}'))
            out.append(item)
        return out

    tree = walk(get_json(f'{HY}cpchapter/getcpchapterbybook/{book}'))
    name = (get_json(f'{HY}cpbook/getcpbookname/{book}') or [''])[0]
    hy_cache[book] = (tree, name)
    return hy_cache[book]


def clean(name):
    """拿掉「p046　」之類的頁碼與多餘空白。"""
    s = re.sub(r'^\s*p?\s*\d+[\s　]*', '', name or '')
    return re.sub(r'[\s　]+', ' ', s).strip()


def clean_book(name):
    return re.sub(r'^[\d\-]+', '', name or '').strip()


def first_leaf(n):
    if n['leaf']:
        return n
    for c in n.get('children', []):
        r = first_leaf(c)
        if r:
            return r
    return None


def all_nodes(tree):
    for n in tree:
        yield n
        yield from all_nodes(n.get('children', []))


def ordinal_nodes(tree):
    """星雲書中「第一 行由品」「第二一 解脫真性無法可說分」這類章節 → {序號: 節點}"""
    found = {}
    for n in all_nodes(tree):
        if n['leaf']:
            continue
        m = re.match(r'^第([〇零一二三四五六七八九十百]+)[\s　]+\S', clean(n['name']))
        if m and cn2int(m.group(1)) is not None:
            found.setdefault(cn2int(m.group(1)), n)
    return found


def hy_link(book, node=None, label=None):
    link = {'book': book, 'label': label}
    if node:
        leaf = first_leaf(node)
        if leaf:
            link['chapter'] = leaf['no']
    return link


def kingkong_splits(book):
    """金剛經 CBETA 本沒有分段，借用星雲《金剛經講話》各分的原典開頭來切三十二分。"""
    tree, _ = hy_tree(book)
    splits = []
    for no, node in sorted(ordinal_nodes(tree).items()):
        leaf = next((c for c in node['children'] if '原典' in c['name']), None)
        if not leaf:
            continue
        data = get_json(f'{HY}cpchapter/getcpcontentsbyno/{leaf["no"]}')
        data = data[0] if isinstance(data, list) else data
        text = strip_tags(re.sub(r'<[^>]+>', '\n', data['cpchapter_contents']))
        lines = [l.strip() for l in text.split('\n') if l.strip() and l.strip() != '原典']
        title = re.sub(r'\*\d+', '', lines[0]).strip()
        body = re.sub(r'\*\d+', '', ''.join(lines[1:3]))
        splits.append({'title': title, 'ordinal': no, 'needle': norm(body)[:12]})
    return splits


# ---------- 原文、註釋、譯文逐段對照 ----------
# 自動對應後逐段人工檢查過；以下是修正（文字為段落開頭，用來找段落）：
#   ('move', 譯文開頭, 經文開頭)：這段譯文應該接在那段經文後面
#   ('merge', 經文開頭)：這段經文和前一段合併（一段譯文橫跨兩段經文時）
DZ_FIXES = {
    'T2008': {
        '行由第一': [
            ('move', '我聽了後，問五祖說', '祖復曰'),
            ('move', '五祖說：「你到廣西懷集', '祖復曰'),
        ],
        '機緣第七': [
            ('merge', '不知一法守空知'),
            ('merge', '諸求二乘人'),
            ('move', '智通聞偈後立即領悟', '通頓悟性智'),
            ('move', '三身原來是我的體性', '三身元我體'),
        ],
        '頓漸第八': [
            ('merge', '師曰：「汝從玉泉來'),
            ('merge', '我今不施功'),
        ],
        '付囑第十': [
            ('merge', '邪迷之時魔在舍'),
            ('merge', '十一月十三日'),
        ],
    },
}


def apply_fixes(units, fixes, jtexts, ytexts, title):
    def unit_of_jing(prefix):
        for k, u in enumerate(units):
            if jtexts[u['j'][0]].strip().startswith(prefix):
                return k
        raise SystemExit(f'{title}：修正表找不到經文「{prefix}」')

    for fix in fixes:
        if fix[0] == 'merge':
            k = unit_of_jing(fix[1])
            a, b = units[k - 1], units.pop(k)
            a['html'] += b['html']
            a['j'] = [a['j'][0], b['j'][1]]
            a['t'] = [min(a['t'][0], b['t'][0]), max(a['t'][1], b['t'][1])]
        elif fix[0] == 'move':
            t = next((i for i, x in enumerate(ytexts) if x.strip().startswith(fix[1])), None)
            if t is None:
                raise SystemExit(f'{title}：修正表找不到譯文「{fix[1]}」')
            k2 = unit_of_jing(fix[2])
            owner = [None] * len(ytexts)
            for k, u in enumerate(units):
                for i in range(*u['t']):
                    owner[i] = k
            owner[t] = k2
            for i in range(len(owner)):  # 前後順序不能倒
                if owner[i] is None:
                    continue
                if i < t:
                    owner[i] = min(owner[i], k2)
                elif i > t:
                    owner[i] = max(owner[i], k2)
            pos = 0
            for k, u in enumerate(units):
                mine = [i for i, o in enumerate(owner) if o == k]
                u['t'] = [mine[0], mine[-1] + 1] if mine else [pos, pos]
                pos = u['t'][1]
        else:
            raise SystemExit(f'未知的修正：{fix}')
    return units

# 星雲大師的講話是在讀者閱讀時才從全集官網讀取，這裡只記下「CBETA 原文的哪一段對應講話的第幾段」。
# 講話內文的分段方式必須和 js/reader.js 的 hyParas() 完全一致。
content_cache = {}


def hy_content(no):
    if no not in content_cache:
        data = get_json(f'{HY}cpchapter/getcpcontentsbyno/{no}')
        content_cache[no] = (data[0] if isinstance(data, list) else data)['cpchapter_contents'] or ''
        time.sleep(0.2)
    return content_cache[no]


def hy_paras(h):
    """以連續兩個以上 <br> 分段，去掉標籤後的空段落不算。"""
    return [p for p in re.split(r'(?:<br\s*/?>\s*){2,}', h) if strip_tags(p).strip()]


def jing_range(ps):
    """經文段落的範圍：「原典」標題之後、「註釋」之前。"""
    texts = [strip_tags(p).strip() for p in ps]
    start = texts.index('原典') + 1 if '原典' in texts else 0
    end = texts.index('註釋') if '註釋' in texts else len(ps)
    return start, end


def bigrams(s):
    s = norm(s)
    return {s[i:i + 2] for i in range(len(s) - 1)}


def phi(x):
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def align_paras(src, tgt, max_a=3, max_b=8):
    """經文段落對譯文段落：依共同字詞與長度比例做單調對齊，回傳 [((a0,a1),(b0,b1)), …]。"""
    gs, gt = [bigrams(x) for x in src], [bigrams(x) for x in tgt]
    ls, lt = [max(1, len(norm(x))) for x in src], [max(1, len(norm(x))) for x in tgt]
    c = sum(lt) / sum(ls)
    s2 = 6.8 * c
    n, m = len(src), len(tgt)
    INF = float('inf')
    D = [[INF] * (m + 1) for _ in range(n + 1)]
    B = [[None] * (m + 1) for _ in range(n + 1)]
    D[0][0] = 0
    for i in range(n + 1):
        for j in range(m + 1):
            if D[i][j] == INF:
                continue
            for a in range(max_a + 1):
                for b in range(max_b + 1):
                    if (a == 0 and b == 0) or i + a > n or j + b > m:
                        continue
                    if a == 0 or b == 0:
                        cost = 12
                    else:
                        A = set().union(*gs[i:i + a])
                        T = set().union(*gt[j:j + b])
                        dice = 2 * len(A & T) / max(1, len(A) + len(T))
                        x, y = sum(ls[i:i + a]), sum(lt[j:j + b])
                        d = (y - x * c) / math.sqrt(max(1, x) * s2)
                        p = max(1e-9, 2 * (1 - phi(abs(d))))
                        cost = -0.5 * math.log(p) - 20 * dice + 1.5 * (a - 1) + 0.3 * (b - 1)
                    if D[i][j] + cost < D[i + a][j + b]:
                        D[i + a][j + b] = D[i][j] + cost
                        B[i + a][j + b] = (a, b)
    out, i, j = [], n, m
    while i or j:
        a, b = B[i][j]
        out.append(((i - a, i), (j - b, j)))
        i, j = i - a, j - b
    return out[::-1]


def refine(beads, src, tgt):
    """重新決定相鄰兩段的交界：把交界附近的譯文段落，分給用字（依罕見程度加權）比較像的那一段經文。"""
    def feats(x):
        x = norm(x)
        return set(x) | {x[i:i + 2] for i in range(len(x) - 1)}
    F = [feats(x) for x in src]
    df = {}
    for fs in F:
        for x in fs:
            df[x] = df.get(x, 0) + 1
    idf = {x: math.log((len(src) + 1) / (n + 0.5)) for x, n in df.items()}
    FT = [feats(x) for x in tgt]

    def sim(t, a, b):
        fs = set().union(*F[a:b])
        tot = sum(idf.get(x, math.log(len(src) + 2)) for x in FT[t]) or 1
        return sum(idf[x] for x in FT[t] & fs) / tot

    beads = [[list(a), list(t)] for a, t in beads]
    for _ in range(3):
        for k in range(len(beads) - 1):
            (a0, a1), t = beads[k]
            (b0, b1), u = beads[k + 1]
            lo, hi = t[0], u[1]
            if hi - lo < 2:
                continue
            best, split = None, t[1]
            for sp in range(lo + 1, hi):
                score = sum(sim(x, a0, a1) for x in range(lo, sp)) + sum(sim(x, b0, b1) for x in range(sp, hi))
                score -= 0.02 * abs(sp - t[1])  # 差不多時維持原本的切法
                if best is None or score > best:
                    best, split = score, sp
            t[1] = u[0] = split
    return [(tuple(a), tuple(t)) for a, t in beads]


def cut_blocks(blocks, cuts):
    """依照 CBETA 漢字位置把段落切開。cuts：漢字序號（遞增），回傳 len(cuts)+1 份 HTML。"""
    # 每個漢字在哪個段落、HTML 的第幾個字元、是否在標籤（夾注）裡
    chars = []
    for bi, (kind, h) in enumerate(blocks):
        depth, i = 0, 0
        while i < len(h):
            if h[i] == '<':
                j = h.index('>', i)
                tag = h[i:j + 1]
                if not tag.startswith('<br'):
                    depth += -1 if tag.startswith('</') else 1
                i = j + 1
                continue
            if h[i] == '&':
                j = h.index(';', i)
                i = j + 1
                continue
            if norm(h[i]):
                chars.append((bi, i, depth))
            i += 1
    OPEN = '「『（《〈“‘　 '
    points = []  # (段落, HTML 位置)；位置 None 代表從段落開頭切
    for k in cuts:
        if k >= len(chars):
            points.append((len(blocks), None))
            continue
        bi, pos, depth = chars[k]
        kind, h = blocks[bi]
        if kind not in ('p',) or depth:
            points.append((bi, None))
            continue
        while pos > 0 and h[pos - 1] in OPEN:
            pos -= 1
        points.append((bi, None if pos == 0 else pos))
    pieces = []
    start = (0, None)
    for end in points + [(len(blocks), None)]:
        out = []
        (sb, sp), (eb, ep) = start, end
        for bi in range(sb, min(eb + 1, len(blocks))):
            kind, h = blocks[bi]
            a = sp if bi == sb and sp else 0
            b = ep if bi == eb and ep is not None else (0 if bi == eb else len(h))
            if b <= a:
                continue
            frag = h[a:b]
            if frag.replace('　', '').strip():
                out.append(block_html(kind, frag))
        pieces.append(''.join(out))
        start = end
    return pieces


def duizhao(sec, parts, fixes=()):
    """產生一品的逐段對照資料；講話沒有「經文／原典」或「譯文」章節時回傳 None。"""
    jing = next((p for p in parts if '經文' in p['label'] or '原典' in p['label']), None)
    yi = next((p for p in parts if '譯文' in p['label']), None)
    if not jing or not yi:
        return None
    jps, yps = hy_paras(hy_content(jing['chapter'])), hy_paras(hy_content(yi['chapter']))
    j0, j1 = jing_range(jps)
    jtexts = [re.sub(r'\*\d+', '', strip_tags(p)) for p in jps]
    ytexts = [strip_tags(p) for p in yps]
    # 金剛經原典開頭的「法會因由分第一」是分名，不在 CBETA 經文裡，併入第一段
    head = 1 if j1 > j0 and re.search(r'分第', jtexts[j0]) and len(norm(jtexts[j0])) < 16 else 0
    beads = refine(align_paras(jtexts[j0 + head:j1], ytexts), jtexts[j0 + head:j1], ytexts)
    beads = [((a + j0 + head, b + j0 + head), t) for (a, b), t in beads]
    if head:
        (a, b), t = beads[0]
        beads[0] = ((j0, b), t)
    # 星雲書中每一段經文的開頭，對到 CBETA 原文的哪一個字
    blocks = [(k, h) for k, h in sec['blocks']]
    cb = ''.join(norm(strip_tags(h)) for k, h in blocks)
    hy = ''
    starts = {}
    for i in range(j0 + head, j1):
        starts[i] = len(hy)
        hy += norm(jtexts[i])
    sm = difflib.SequenceMatcher(None, cb, hy, autojunk=False)
    mb = sm.get_matching_blocks()

    def to_cb(k):
        for a, b, size in mb:
            if b <= k < b + size:
                return a + (k - b)
            if b > k:
                return a
        return len(cb)

    body = blocks
    cuts = [to_cb(starts[max(a, j0 + head)]) for (a, b), t in beads[1:]]
    # 切點必須遞增；對不上的就和前一段合併
    merged, last = [], -1
    for bead, cut in zip(beads, [0] + cuts):
        if merged and cut <= last:
            (pa, pb), (pc, pd) = merged[-1][0]
            (a, b), (c, d) = bead
            merged[-1] = (((pa, b), (pc, d)), merged[-1][1])
            continue
        merged.append((bead, cut))
        last = cut
    pieces = cut_blocks(body, [cut for _, cut in merged[1:]])
    units = [{'html': html_, 'j': list(j), 't': list(t)} for ((j, t), _), html_ in zip(merged, pieces)]
    # 原文切不開的（例如偈頌整段），和下一段合併
    k = 0
    while k < len(units):
        if not units[k]['html'] and len(units) > 1:
            nxt = units[k + 1] if k + 1 < len(units) else units[k - 1]
            nxt['j'] = [min(nxt['j'][0], units[k]['j'][0]), max(nxt['j'][1], units[k]['j'][1])]
            nxt['t'] = [min(nxt['t'][0], units[k]['t'][0]), max(nxt['t'][1], units[k]['t'][1])]
            units.pop(k)
            continue
        k += 1
    if norm(strip_tags(''.join(u['html'] for u in units))) != cb:
        raise SystemExit(f'{sec["title"]}：切段後的原文和 CBETA 不一致，停止轉檔')
    units = apply_fixes(units, fixes, jtexts, ytexts, sec['title'])
    jiang = [p for p in parts if p is not jing and p is not yi]
    return {'jing': jing['chapter'], 'yi': yi['chapter'], 'jn': len(jps), 'tn': len(yps),
            'jiang': jiang, 'units': units}


def lg_rows(blocks):
    """偈頌整塊無法從中間切開：拆成一行一塊（輸出時再合併）。"""
    out = []
    for kind, h in blocks:
        rows = re.findall(r'<div class="lg-row">.*?</div>', h) if kind == 'lg' else []
        if rows and norm(strip_tags(''.join(rows))) == norm(strip_tags(h)):
            out += [('lgr', r) for r in rows]
        else:
            out.append((kind, h))
    return out


def join_lg(h):
    return h.replace('</div></div><div class="lg"><div class="lg-row">', '</div><div class="lg-row">')


def quote_pos(t, grams, n=4):
    """講話段落 t（只含漢字）若大部分是引用經文，回傳 [(經文位置, 吻合字數)]。"""
    if len(t) < 8:
        return []
    votes = Counter()
    for i in range(len(t) - n + 1):
        for pos in grams.get(t[i:i + n], ()):
            votes[pos - i] += 1
    total = len(t) - n + 1
    return [(max(o, 0), c) for o, c in votes.most_common(3) if c >= 0.6 * total]


def jiang_duizhao(sec, cfg):
    """講話不附譯文的經：原文依講話引用經文的地方切段，每段後面接星雲大師對這段的講解。"""
    blocks = lg_rows(sec['blocks'])
    cb = ''.join(norm(strip_tags(h)) for _, h in blocks)
    grams, grams3 = {}, {}
    for i in range(len(cb) - 2):
        grams3.setdefault(cb[i:i + 3], []).append(i)
        if i < len(cb) - 3:
            grams.setdefault(cb[i:i + 4], []).append(i)
    tree, bname = hy_tree(cfg['book'])
    names = {}

    def walk(ns):
        for x in ns:
            names[x['no']] = clean(x['name'])
            walk(x.get('children', []))
    walk(tree)
    chapters, flat = [], []  # flat：(章序, 段序, 只含漢字的文字)
    for no in cfg['chapters']:
        ps = hy_paras(hy_content(no))
        chapters.append({'no': no, 'label': names.get(no, ''), 'n': len(ps)})
        for i, p in enumerate(ps):
            flat.append((len(chapters) - 1, i, norm(strip_tags(re.sub(r'\*\d+', '', p)))))
    # 候選錨點：(flat 序號, 經文位置, 權重, 是否為純引文)
    cands = []
    if cfg.get('auto', True):
        for k, (_, _, t) in enumerate(flat):
            # 短句（偈頌一行）用三字比對，容許一兩個異體字
            for pos, c in (quote_pos(t, grams3, 3) if len(t) < 20 else quote_pos(t, grams)):
                pure = difflib.SequenceMatcher(None, t, cb[pos:pos + len(t)], autojunk=False).ratio() >= 0.85
                cands.append((k, pos, c, pure))
    cut_only = []
    for no, needle in cfg.get('anchors', []):
        pos = cb.find(norm(needle))
        if pos < 0:
            raise SystemExit(f'{sec["title"]}：經文裡找不到「{needle}」')
        if no is None:
            cut_only.append(pos)
            continue
        ci = next(i for i, c in enumerate(chapters) if c['no'] == no)
        k = next(i for i, f in enumerate(flat) if f[0] == ci)
        cands.append((k, pos, 10 ** 6, False))
    # 依講話順序、經文位置都遞增，選總吻合字數最大的一組錨點
    cands.sort(key=lambda x: (x[0], x[1]))
    best = []
    for i, (k, pos, w, q) in enumerate(cands):
        prev = max((j for j in range(i) if cands[j][0] < k and cands[j][1] <= pos),
                   key=lambda j: best[j][0], default=None)
        best.append((w + (best[prev][0] if prev is not None else 0), prev))
    chain, i = [], max(range(len(cands)), key=lambda j: best[j][0]) if cands else None
    while i is not None:
        chain.append(cands[i])
        i = best[i][1]
    chain.reverse()
    # 切點：錨點位置與只切不配講解的位置
    cuts = sorted({pos for _, pos, _, _ in chain if pos > 0} | set(p for p in cut_only if p > 0))
    pieces = cut_blocks(blocks, cuts)
    starts = [0] + cuts
    units = [{'html': join_lg(h), 'h': []} for h in pieces]

    def unit_at(pos):
        return max(i for i, s in enumerate(starts) if s <= pos)

    # 每段講解屬於它之前最近的錨點；第一個錨點之前的講解（前言）歸第一段
    owner = [None] * len(flat)
    skip = set()
    for n, (k, pos, _, q) in enumerate(chain):
        end = chain[n + 1][0] if n + 1 < len(chain) else len(flat)
        nxt = unit_at(chain[n + 1][1]) if n + 1 < len(chain) else None
        for x in range(0 if n == 0 else k, end):
            owner[x] = unit_at(pos) if x >= k or flat[x][0] == flat[k][0] else 0
            # 新的一章開頭、還沒引經文前的段落（如小標題），歸下一段
            if nxt is not None and x > k and flat[x][0] != flat[k][0] and flat[x][0] == flat[end][0]:
                owner[x] = nxt
        if q:
            skip.add(k)
    if not chain:
        owner = [0] * len(flat)
    for x, (ci, pi, _) in enumerate(flat):
        if owner[x] is None or x in skip:
            continue
        h = units[owner[x]]['h']
        if h and h[-1][0] == ci and h[-1][2] == pi:
            h[-1][2] = pi + 1
        else:
            h.append([ci, pi, pi + 1])
    # 原文切不開的空段，講解併入下一段
    k = 0
    while k < len(units):
        if not units[k]['html'] and len(units) > 1:
            nxt = units[k + 1] if k + 1 < len(units) else units[k - 1]
            nxt['h'] = sorted(units[k]['h'] + nxt['h'])
            units.pop(k)
            continue
        k += 1
    # 沒有講解的原文併入下一段，講解放在整段之後
    k = 0
    while k < len(units) - 1:
        if not units[k]['h']:
            units[k + 1]['html'] = join_lg(units[k]['html'] + units[k + 1]['html'])
            units.pop(k)
            continue
        k += 1
    if norm(strip_tags(''.join(u['html'] for u in units))) != cb:
        raise SystemExit(f'{sec["title"]}：切段後的原文和 CBETA 不一致，停止轉檔')
    return {'kind': 'jiang', 'book': cfg['book'], 'label': clean_book(bname), 'chapters': chapters, 'units': units}


# ---------- 主程式 ----------
def build(cfg):
    work = cfg['work']
    meta = get_json(f'{CBETA}works?work={work}')['results'][0]
    juans = cfg.get('juans') or list(range(1, int(meta['juan']) + 1))
    all_blocks, notice = [], None
    for j in juans:
        data = get_json(f'{CBETA}juans?work={work}&juan={j}')
        root = parse(data['results'][0])
        body = find(root, lambda n: n.attrs.get('id') == 'body')
        all_blocks += blocks(body)
        notice = notice or notice_of(root)
        time.sleep(0.5)

    # 切成段落（每個標題開一段）
    title = cfg.get('title') or meta['title']
    sections = []
    cur = None
    pending = []  # 第一個標題前的經號、經題等，併入第一段
    for kind, level, h in all_blocks:
        if kind == 'head':
            t = strip_tags(h).strip().lstrip('◎')
            if cfg.get('stop_at') and cfg['stop_at'] in t:
                break
            if t.startswith(meta['title']) and len(t) > len(meta['title']) + 1:
                t = t[len(meta['title']):]  # 「妙法蓮華經方便品第二」→「方便品第二」
            if pending and len(norm(''.join(strip_tags(x) for _, x in pending))) > 120:
                # 標題前已有正文（如金剛經整部經在「真言」之前），自成一段
                sections.append({'title': title, 'level': 1, 'blocks': pending})
                pending = []
            cur = {'title': t, 'level': level, 'heading': strip_tags(h).strip(), 'blocks': pending}
            pending = []
            sections.append(cur)
            continue
        t = re.sub(r'（.*?）', '', strip_tags(h)).strip()
        if kind == 'juan' and cur and '序' in cur['title'] and norm(t) == norm(meta['title']):
            # 序文之後的經題（如心經）另開一段
            cur = {'title': t, 'level': 1, 'blocks': []}
            sections.append(cur)
        (cur['blocks'] if cur else pending).append((kind, h))
    if pending:
        sections.insert(0, {'title': title, 'level': 1, 'blocks': pending})

    if cfg.get('split_by_hy'):
        sections = split_sections(sections, kingkong_splits(cfg['split_by_hy']))

    # 對應星雲大師講話
    links_book = []
    for rule in cfg.get('hy', []):
        tree, bname = hy_tree(rule['book'])
        bname = clean_book(bname)
        if rule['mode'] == 'book':
            links_book.append({'book': rule['book'], 'label': bname})
        elif rule['mode'] == 'sections':
            for s in sections:
                if rule['match'] in s['title'] and '序' not in s['title']:
                    s.setdefault('hy', []).append({'book': rule['book'], 'label': bname})
        elif rule['mode'] == 'ordinal':
            if not any(l['book'] == rule['book'] for l in links_book):
                links_book.append({'book': rule['book'], 'label': bname})
            nodes = ordinal_nodes(tree)
            for s in sections:
                n = s.get('ordinal')
                if n is None:
                    m = re.search(r'第([〇零一二三四五六七八九十百]+)$', s['title'])
                    n = cn2int(m.group(1)) if m else None
                if n is None or n not in nodes:
                    continue
                node = nodes[n]
                parts = [{'book': rule['book'], 'chapter': c['no'], 'label': clean(c['name'])}
                         for c in node.get('children', []) if c['leaf']]
                s.setdefault('hy', []).append({
                    'book': rule['book'], 'label': f'{bname}・{clean(node["name"])}',
                    'chapter': parts[0]['chapter'] if parts else None, 'parts': parts})
                dz = duizhao(s, parts, DZ_FIXES.get(cfg['id'], {}).get(s['title'], []))
                if dz:
                    s['duizhao'] = dz

    if cfg.get('jdz'):
        rule = cfg['jdz']
        sec = sections[rule['section']] if isinstance(rule['section'], int) else \
            next(x for x in sections if x['title'] == rule['section'])
        sec['duizhao'] = jiang_duizhao(sec, rule)

    out = {
        'id': cfg['id'], 'work': work, 'juans': juans, 'title': title,
        'byline': meta.get('byline', ''), 'category': meta.get('category', ''),
        'source': f'https://cbetaonline.dila.edu.tw/zh/{work}_{juans[0]:03d}',
        **({'note': cfg['note']} if cfg.get('note') else {}),
        'notice': notice, 'hy': links_book,
        'sections': [{
            'title': s['title'], 'level': s['level'],
            **({'heading': s['heading']} if s.get('heading') else {}),
            **({'hy': s['hy']} if s.get('hy') else {}),
            'html': ''.join(block_html(k, h) for k, h in s['blocks']),
            **({'duizhao': s['duizhao']} if s.get('duizhao') else {}),
        } for s in sections],
    }
    return out


def split_sections(sections, splits):
    """依照 needle 文字把段落重新切開（切點落在包含該文字的段落開頭）。"""
    flat = []
    for s in sections:
        if s.get('heading'):
            flat.append(('h', html.escape(s['heading'], quote=False)))
        flat += s['blocks']
    texts = [norm(strip_tags(h)) for _, h in flat]
    offsets, total = [], 0
    for t in texts:
        offsets.append(total)
        total += len(t)
    whole = ''.join(texts)
    starts = []
    pos = 0
    for sp in splits:
        idx = None
        for size in (12, 8, 6, 4):
            needle = sp['needle'][:size]
            at = whole.find(needle, offsets[pos]) if needle else -1
            if at >= 0:
                idx = max(i for i, o in enumerate(offsets) if o <= at)
                break
        if idx is None:
            print(f'  ！找不到「{sp["title"]}」的切點，略過', file=sys.stderr)
            continue
        starts.append((idx, sp))
        pos = idx
    result = []
    for n, (idx, sp) in enumerate(starts):
        begin = 0 if n == 0 else idx  # 經號、經題併入第一分
        end = starts[n + 1][0] if n + 1 < len(starts) else len(flat)
        result.append({'title': sp['title'], 'level': 1, 'ordinal': sp['ordinal'], 'blocks': flat[begin:end]})
    return result


def main():
    only = set(sys.argv[1:])
    OUT.mkdir(exist_ok=True)
    for cfg in WORKS:
        if only and cfg['id'] not in only:
            continue
        print('下載', cfg['id'], '…')
        data = build(cfg)
        (OUT / f'{cfg["id"]}.json').write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        n_links = sum(1 for s in data['sections'] if s.get('hy'))
        print(f'  {data["title"]}：{len(data["sections"])} 段，{n_links} 段有星雲講話對應')

    # 目錄與反查表（星雲章節 → 原典段落）
    index = {'works': [], 'hy': {}}
    for cfg in WORKS:
        f = OUT / f'{cfg["id"]}.json'
        if not f.exists():
            continue
        d = json.loads(f.read_text(encoding='utf-8'))
        books = list(d['hy'])
        for s in d['sections']:  # 只對應某一品的講話（如普門品）也列出來
            for link in s.get('hy', []):
                if not any(b['book'] == link['book'] for b in books):
                    books.append({'book': link['book'], 'label': link['label']})
        index['works'].append({'id': d['id'], 'title': d['title'], 'byline': d['byline'],
                               'sections': len(d['sections']), 'hy': books})
        for link in d['hy']:
            entry = index['hy'].setdefault(str(link['book']), [])
            if not any(e['work'] == d['id'] for e in entry):
                entry.append({'work': d['id'], 'title': d['title'], 'chapters': {}})
        for i, s in enumerate(d['sections']):
            for link in s.get('hy', []):
                entry = index['hy'].setdefault(str(link['book']), [])
                e = next((e for e in entry if e['work'] == d['id']), None)
                if not e:
                    e = {'work': d['id'], 'title': d['title'], 'chapters': {}}
                    entry.append(e)
                for p in link.get('parts', []):
                    e['chapters'][str(p['chapter'])] = i
                if not link.get('parts'):
                    e.setdefault('section', i)
    (OUT / 'index.json').write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding='utf-8')
    print('已更新 cbeta/index.json')


if __name__ == '__main__':
    main()
