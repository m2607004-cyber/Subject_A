"""IPA公開の科目A免除試験PDFから、問題ごとの画像と解答データを作る。

使い方:
    python tools/download.py          # PDFを tools/cache/ に取得
    python tools/extract.py           # docs/img/ と docs/data/exams.json を生成
    python tools/extract.py 20190609  # 指定した回だけ処理（確認用）
"""
import glob
import json
import os
import re
import subprocess
import sys
import unicodedata

import numpy as np
import pymupdf
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "tools", "cache")
OUT = os.path.join(ROOT, "docs")
MANUAL = os.path.join(ROOT, "tools", "manual_answers.json")

DPI = 150
TAB = "\t"
INK = 150          # これより暗い画素を「文字」とみなす
FOOTER = 0.925     # ページ下部のページ番号を除外


def parse_answers(path, key, manual):
    if key in manual:
        m = manual[key]
        fields = m.get("fields") or [None] * len(m["answers"])
        return [(i + 1, a, f) for i, (a, f) in enumerate(zip(m["answers"], fields))]
    text = unicodedata.normalize("NFKC", "".join(p.get_text() for p in pymupdf.open(path)))
    rows = re.findall(r"問\s*(\d+)\s+([アイウエ])\s*([TMS])?", text)
    out = sorted({int(n): (int(n), a, f or None) for n, a, f in rows}.values())
    return out


def guess_field(n, total):
    """分野が書かれていない回は、IPAの出題順（T→M→S）から推定する。"""
    if total == 80:
        return "T" if n <= 50 else "M" if n <= 60 else "S"
    return "T" if n <= 41 else "M" if n <= 48 else "S"


def page_array(page):
    pix = page.get_pixmap(dpi=DPI, colorspace=pymupdf.csGRAY)
    return np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.stride)[:, : pix.width].copy()


def text_lines(img):
    """インクのある行をまとめて (top, bottom, left_x) のリストにする。"""
    h, w = img.shape
    ink = img < INK
    # 左右の端（スキャンの影など）を無視
    ink[:, : int(w * 0.03)] = False
    ink[:, int(w * 0.97):] = False
    ink[int(h * FOOTER):, :] = False
    ink[: int(h * 0.03), :] = False
    rows = ink.sum(1) > 0
    lines, y = [], 0
    while y < h:
        if rows[y]:
            top = y
            while y < h and (rows[y] or rows[min(y + 1, h - 1)] or rows[min(y + 2, h - 1)]):
                y += 1
            if y - top >= 6:
                # スキャンの小さな汚れを行頭と誤認しないよう、ある程度インクがまとまった位置を端とする
                dens = np.convolve(ink[top:y].sum(0), np.ones(8), "same")
                xs = np.where(dens >= 12)[0]
                if len(xs) == 0:
                    xs = np.where(ink[top:y].any(0))[0]
                lines.append((top, y, int(xs[0]), int(xs[-1])))
        y += 1
    # ページ下部の中央にある短い行はページ番号（「－ 27 －」）なので除く
    lines = [ln for ln in lines if not (
        ln[0] > h * 0.85 and ln[3] - ln[2] < w * 0.15 and abs((ln[2] + ln[3]) / 2 - w / 2) < w * 0.08)]
    return lines


def glyph(img, line, size):
    """行の1文字目（最初の空白列まで）を切り出し、24x24に正規化する。"""
    top, bot, x0, _ = line
    reg = img[top:bot, x0: x0 + size * 2] < INK
    cols = reg.any(0)
    if not cols.any():
        return np.zeros((24, 24), np.float32)
    first = int(np.argmax(cols))
    reg, cols = reg[:, first:], cols[first:]
    end = 0
    while end < len(cols) and (cols[end] or (end + 1 < len(cols) and cols[end + 1])):
        end += 1
    reg = reg[:, : max(end, 1)]
    rows = np.where(reg.any(1))[0]
    if len(rows) == 0:
        return np.zeros((24, 24), np.float32)
    reg = reg[rows[0]: rows[-1] + 1]
    im = Image.fromarray((reg * 255).astype(np.uint8)).resize((24, 24), Image.BILINEAR)
    return (np.asarray(im) > 80).astype(np.float32)


def similarity(a, b):
    best = 0.0
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            s = np.roll(np.roll(b, dy, 0), dx, 1)
            inter = (a * s).sum()
            union = np.maximum(a, s).sum() or 1
            best = max(best, inter / union)
    return best


def find_starts(pages):
    """各ページの「問」で始まる行を探す。"""
    cands = []
    for pi, (img, lines) in enumerate(pages):
        w = img.shape[1]
        if not lines:
            continue
        for li, ln in enumerate(lines):
            cands.append((pi, li, ln, w))
    if not cands:
        return [], {}
    # スキャンごとに左右の位置がずれるので、ページごとに一番左の列を「問」の列とみなす
    page_x = {}
    for pi, (img, lines) in enumerate(pages):
        if lines:
            page_x[pi] = min(l[2] for l in lines)
    near = [c for c in cands if c[2][2] <= page_x[c[0]] + 15]
    label_x = page_x
    size = int(DPI * 0.16)  # 「問」1文字ぶん（約4mm）
    gl = [glyph(pages[c[0]][0], c[2], size) for c in near]
    # 他の候補と最も似ている字形を「問」の見本とする
    n = len(gl)
    sample = gl[:: max(1, n // 40)]
    scores = [np.mean(sorted(similarity(g, s) for s in sample)[-max(3, len(sample) // 2):]) for g in gl]
    refs = [gl[i] for i in np.argsort(scores)[-8:]]
    sims = [max(similarity(g, r) for r in refs) for g in gl]
    return [(c[0], c[1], sc) for c, sc in zip(near, sims)], label_x


def ocr_pages(key, pages):
    """ページ画像をWindowsの日本語OCRにかけ、{ページ番号: [(y, x, 文字列)]} を返す（結果はキャッシュ）。"""
    d = os.path.join(CACHE, "ocr", key)
    tsv = os.path.join(d, "ocr.tsv")
    if not os.path.exists(tsv):
        os.makedirs(d, exist_ok=True)
        paths = []
        for i, (img, _) in enumerate(pages):
            path = os.path.join(d, f"p{i:02d}.png")
            Image.fromarray(img).save(path)
            paths.append(path)
        lst = os.path.join(d, "list.txt")
        open(lst, "w", encoding="utf-8").write("\n".join(paths))
        subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
                        os.path.join(ROOT, "tools", "ocr.ps1"), lst, tsv], check=True)
        for path in paths:
            os.remove(path)
    out = {}
    for row in open(tsv, encoding="utf-8").read().splitlines():
        path, y, x, text = row.split(TAB, 3)
        pi = int(re.search(r"p(\d+)\.png$", path).group(1))
        out.setdefault(pi, []).append((int(y), int(x), unicodedata.normalize("NFKC", text)))
    return out


def pick_starts(pages, cands, count, ocr):
    """OCRで読めた「問N」を基準に、読めなかった番号は位置と字形の類似度で埋める。"""
    # 図などが左にはみ出したページでは「問」の行が候補から漏れるので、OCRで「問N」と読めた行は必ず候補に入れる
    # 番号を読み違えていても「問＋数字」と読めた行は、問の開始行である可能性が高い
    score = {(pi, li): sc for pi, li, sc in cands}
    for pi, (_, lines) in enumerate(pages):
        for li, (top, _, left, _) in enumerate(lines):
            if any(re.match(r"^[問間閏聞]\s*\d", t) and abs(y - top) <= 15 and abs(x - left) <= 40
                   for y, x, t in ocr.get(pi, [])):
                score[(pi, li)] = max(score.get((pi, li), 0.0), 0.95)
    cands = sorted((pi, li, sc) for (pi, li), sc in score.items())
    nums = []
    for pi, li, sc in cands:
        top, _, left, _ = pages[pi][1][li]
        num = None
        for y, x, text in ocr.get(pi, []):
            m = re.match(r"^[問間閏聞]\s*(\d{1,2})", text)
            if m and abs(y - top) <= 15 and abs(x - left) <= 40:
                num = int(m.group(1))
        nums.append(num if num and 1 <= num <= count else None)
    # 番号が位置の順に増えていく最長の並びだけを信用する
    pts = [(n, i) for i, n in enumerate(nums) if n]
    best = [1] * len(pts)
    prev = [-1] * len(pts)
    for j in range(len(pts)):
        for k in range(j):
            if pts[k][0] < pts[j][0] and pts[k][1] < pts[j][1] and best[k] + 1 > best[j]:
                best[j], prev[j] = best[k] + 1, k
    kept = []
    j = int(np.argmax(best)) if pts else -1
    while j >= 0:
        kept.append(pts[j])
        j = prev[j]
    kept.reverse()
    # 補完に使う行は、OCRで確認できた「問」と同じ列（ページごと、なければ全体の中央値）にあるものに限る
    left_of = lambda i: pages[cands[i][0]][1][cands[i][1]][2]
    xs_by_page = {}
    for _, i in kept:
        xs_by_page.setdefault(cands[i][0], []).append(left_of(i))
    all_xs = [x for xs in xs_by_page.values() for x in xs]
    mid = float(np.median(all_xs)) if all_xs else None

    def in_column(i):
        xs = xs_by_page.get(cands[i][0])
        ref = float(np.median(xs)) if xs else mid
        return ref is None or abs(left_of(i) - ref) <= (8 if xs else 25)

    anchors = [(0, -1)] + kept + [(count + 1, len(cands))]
    chosen = [i for _, i in kept]
    low = 1.0
    for (an, ai), (bn, bi) in zip(anchors, anchors[1:]):
        need = bn - an - 1
        if need <= 0:
            continue
        pool = [i for i in range(ai + 1, bi) if in_column(i)]  # OCRが別の番号に読み違えた行も候補に含める
        if an == 0:
            pool = pool[-need * 3:]  # 表紙側の行は問1の直前だけ
        pick = sorted(pool, key=lambda i: -cands[i][2])[:need]
        if len(pick) < need:
            return None, f"問{an + 1}〜問{bn - 1} の位置を特定できない"
        low = min([low] + [cands[i][2] for i in pick])
        chosen += pick
    if low < 0.45:
        return None, f"OCRで読めなかった問の字形が不確か（類似度 {low:.2f}）"
    chosen.sort()
    return [(cands[i][0], cands[i][1]) for i in chosen], f"OCR {len(kept)}/{count}, 補完の最低類似度 {low:.2f}"


def crop_questions(pdf, count, key):
    doc = pymupdf.open(pdf)
    pages = []
    for p in doc:
        img = page_array(p)
        pages.append((img, text_lines(img)))
    cands, label_x = find_starts(pages)
    starts, info = pick_starts(pages, cands, count, ocr_pages(key, pages))
    if starts is None:
        return None, info
    # 全ページの行を1列に並べ、問の開始行から次の問の直前までを1問とする
    flat = [(p, l) for p, (_, lines) in enumerate(pages) for l in range(len(lines))]
    pos = {pl: i for i, pl in enumerate(flat)}
    idx = [pos[s] for s in starts]
    qs = []
    for i, st in enumerate(idx):
        if i + 1 < len(idx):
            seg = flat[st: idx[i + 1]]
        else:  # 最終問は同じページの終わりまで
            seg = [pl for pl in flat[st:] if pl[0] == flat[st][0]]
        parts = []
        for p in sorted({pl[0] for pl in seg}):
            ls = [pages[p][1][l] for q, l in seg if q == p]
            parts.append((p, max(0, ls[0][0] - 8), ls[-1][1] + 8))
        qs.append(parts)
    return (pages, qs, label_x, info), None


def render(pages, parts, label_x, path):
    imgs = []
    for p, top, bot in parts:
        img = pages[p][0]
        w = img.shape[1]
        lx = label_x[p] if isinstance(label_x, dict) else label_x
        left = max(0, lx - 10)
        right = min(w, left + int(w * 0.84))
        imgs.append(img[top:bot, left:right])
    width = max(i.shape[1] for i in imgs)
    gap = 12
    total = sum(i.shape[0] for i in imgs) + gap * (len(imgs) - 1)
    canvas = np.full((total, width), 255, np.uint8)
    y = 0
    for i in imgs:
        canvas[y: y + i.shape[0], : i.shape[1]] = i
        y += i.shape[0] + gap
    # 薄い背景ノイズを白に飛ばし、16階調に減色して軽くする
    canvas = np.where(canvas > 215, 255, canvas)
    im = Image.fromarray(canvas).quantize(16, dither=Image.Dither.NONE)
    im.save(path, optimize=True)
    return canvas.shape


def label(key, with_day=False):
    y = int(key[:4])
    m = int(key[4:6])
    era = f"令和{y - 2018}年" if y >= 2019 else f"平成{y - 1988}年"
    if y == 2019 and m < 5:
        era = "平成31年"
    if y == 2019 and m >= 5:
        era = "令和元年"
    day = f"{int(key[6:8])}日" if with_day else ""
    return f"{y}年{m}月{day}（{era}）"


def exam_id(key):
    """基本は YYYY-MM。同じ月に2回ある場合（2011年7月）だけ日付まで付ける。"""
    same_month = glob.glob(os.path.join(CACHE, f"tokurei_ans_{key[:6]}*_FE.pdf"))
    if len(same_month) > 1 and len(key) == 8:
        return f"{key[:4]}-{key[4:6]}-{key[6:]}"
    return f"{key[:4]}-{key[4:6]}"


def main():
    only = set(sys.argv[1:])
    manual = json.load(open(MANUAL, encoding="utf-8")) if os.path.exists(MANUAL) else {}
    data_path = os.path.join(OUT, "data", "exams.json")
    exams = {}
    if only and os.path.exists(data_path):
        exams = {e["id"]: e for e in json.load(open(data_path, encoding="utf-8"))["exams"]}
    report = []
    for ans in sorted(glob.glob(os.path.join(CACHE, "tokurei_ans_*_FE.pdf"))):
        key = re.search(r"ans_(\d+)_", ans).group(1)
        if only and key not in only:
            continue
        mondai = ans.replace("_ans_", "_Mondai_")
        answers = parse_answers(ans, key, manual)
        if not answers or [a[0] for a in answers] != list(range(1, len(answers) + 1)):
            report.append(f"{key}: 解答を読み取れず（tools/manual_answers.json に追加してください）")
            continue
        res, err = crop_questions(mondai, len(answers), key)
        if err:
            report.append(f"{key}: {err}")
            continue
        pages, qs, label_x, info = res
        eid = exam_id(key)
        img_dir = os.path.join(OUT, "img", eid)
        os.makedirs(img_dir, exist_ok=True)
        questions = []
        for (n, a, f), parts in zip(answers, qs):
            render(pages, parts, label_x, os.path.join(img_dir, f"{n:02d}.png"))
            questions.append({
                "n": n,
                "answer": a,
                "field": f or guess_field(n, len(answers)),
                "fieldGuessed": f is None,
            })
        day = key[6:8] if len(key) == 8 else ""
        exams[eid] = {
            "id": eid,
            "label": label(key, with_day=len(eid) > 7),
            "date": f"{key[:4]}-{key[4:6]}" + (f"-{day}" if day else ""),
            "count": len(answers),
            "passLine": 48 if len(answers) == 80 else 36,
            "source": os.path.basename(mondai),
            "questions": questions,
        }
        report.append(f"{key}: OK {len(answers)}問 ({info})")
        print(report[-1], flush=True)
    os.makedirs(os.path.dirname(data_path), exist_ok=True)
    out = {"exams": sorted(exams.values(), key=lambda e: e["id"], reverse=True)}
    with open(data_path, "w", encoding="utf-8") as fp:
        json.dump(out, fp, ensure_ascii=False, separators=(",", ":"))
    print("\n".join(r for r in report if "OK" not in r))


if __name__ == "__main__":
    main()
