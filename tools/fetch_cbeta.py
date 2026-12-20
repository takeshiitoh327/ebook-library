#!/usr/bin/env python3
"""從 CBETA API 下載佛經原典，轉成閱讀器用的 JSON，並對應星雲大師全集的講話章節。

CBETA 的 API 不允許瀏覽器跨網域讀取，所以在這裡先轉好存進 cbeta/ 一起發布。
經文內容保持原樣（只拿掉行號、校勘註等排版標記），並保留 CBETA 版權與版本資訊。

用法：python3 tools/fetch_cbeta.py            # 下載全部
      python3 tools/fetch_cbeta.py T2008      # 只下載指定經典（目錄 index.json 一律重建）
      python3 tools/fetch_cbeta.py --index    # 只重建 index.json
"""
import html
import json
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
    {'id': 'T0251', 'work': 'T0251', 'hy': [{'book': 8, 'mode': 'book'}]},
    {'id': 'T0262', 'work': 'T0262',
     'hy': [{'book': 18, 'mode': 'book'}, {'book': 11, 'mode': 'sections', 'match': '普門品'}]},
    {'id': 'T0475', 'work': 'T0475', 'hy': [{'book': 15, 'mode': 'book'}]},
    {'id': 'T0353', 'work': 'T0353',
     'hy': [{'book': 14, 'mode': 'book'}, {'book': 14, 'mode': 'sections', 'match': '十受章'}]},
    {'id': 'T0779', 'work': 'T0779', 'hy': [{'book': 17, 'mode': 'book'}]},
    {'id': 'T0293-40', 'work': 'T0293', 'juans': [40], 'title': '大方廣佛華嚴經・普賢行願品（卷四十）',
     'hy': [{'book': 19, 'mode': 'book'}]},
    {'id': 'T0310-98', 'work': 'T0310', 'juans': [98], 'title': '大寶積經・妙慧童女會（卷九十八）',
     'stop_at': '恒河上優婆夷會', 'hy': [{'book': 13, 'mode': 'book'}]},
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
