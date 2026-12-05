"""Before / after change report.

Groups saved frames that look at the same spot (position <= 15 m, heading <= 40 deg) at different times,
aligns the older photo onto the newer one (ORB + homography), and finds what changed:
  * detected objects that appeared (NEW, circled in pink on the "after" photo) or disappeared (GONE, grey on "before")
  * regions whose pixels changed a lot (highlighted in yellow on "after")
Writes ~/GETUP-footage/reports/<timestamp>/index.html + annotated images.
"""
from __future__ import annotations
import html, json, math, os, time
from pathlib import Path
import cv2
import numpy as np

import pipeline as P

MAX_DIST_M = float(os.environ.get('GETUP_PAIR_DIST', 15))
MAX_HEADING = float(os.environ.get('GETUP_PAIR_HEADING', 40))
MIN_GAP_S = float(os.environ.get('GETUP_PAIR_MIN_GAP', 60))      # photos must be at least this far apart in time
PINK, YELLOW, GREY, WHITE = (162, 95, 255), (61, 197, 255), (150, 150, 150), (255, 255, 255)   # BGR


# ---------------------------------------------------------------- loading
def load_frames(data: Path):
    out = []
    for log in data.glob('*/*/frames.jsonl'):
        for line in log.read_text().splitlines():
            try: r = json.loads(line)
            except json.JSONDecodeError: continue
            m = r.get('meta', {})
            if 'lat' not in m: continue
            out.append({'path': log.parent / r['frame'], 'lat': float(m['lat']), 'lng': float(m['lng']),
                        'heading': float(m.get('heading') or 0), 'ts': float(m.get('ts', 0)) / 1000,
                        'device': m.get('device_id', '?'), 'detections': r.get('detections', [])})
    return [f for f in out if f['path'].exists()]


def group_frames(frames):
    groups = []
    for f in sorted(frames, key=lambda x: x['ts']):
        for g in groups:
            ref = g[0]
            if P.dist((f['lat'], f['lng']), (ref['lat'], ref['lng'])) <= MAX_DIST_M and \
               abs((f['heading'] - ref['heading'] + 540) % 360 - 180) <= MAX_HEADING:
                g.append(f); break
        else:
            groups.append([f])
    pairs = []
    for g in groups:
        before, after = g[0], g[-1]
        if after['ts'] - before['ts'] >= MIN_GAP_S:
            pairs.append((before, after))
    return pairs


# ---------------------------------------------------------------- image work
def ensure_boxes(frame, img_rgb):
    """Older logs may lack bboxes: re-run the detector on the saved (already blurred) image."""
    if frame['detections'] and all('bbox' in d for d in frame['detections']):
        return frame['detections']
    try:
        import detect
        from PIL import Image
        street, _ = detect.detect(Image.fromarray(img_rgb))
        return [{'label': d['label'], 'type': d['type'], 'conf': d['conf'], 'bbox': d['bbox']} for d in street]
    except Exception as e:
        print('re-detect failed:', e); return []


def align(before, after):
    """Homography mapping `before` pixels onto `after`, or None."""
    g1, g2 = cv2.cvtColor(before, cv2.COLOR_BGR2GRAY), cv2.cvtColor(after, cv2.COLOR_BGR2GRAY)
    orb = cv2.ORB_create(4000)
    k1, d1 = orb.detectAndCompute(g1, None); k2, d2 = orb.detectAndCompute(g2, None)
    if d1 is None or d2 is None or len(k1) < 30 or len(k2) < 30: return None
    m = cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(d1, d2, k=2)
    good = [a for a, b in (x for x in m if len(x) == 2) if a.distance < 0.75 * b.distance]
    if len(good) < 25: return None
    src = np.float32([k1[x.queryIdx].pt for x in good]).reshape(-1, 1, 2)
    dst = np.float32([k2[x.trainIdx].pt for x in good]).reshape(-1, 1, 2)
    H, mask = cv2.findHomography(src, dst, cv2.RANSAC, 5.0)
    if H is None or mask.sum() < 20: return None
    return H


def changed_regions(before, after, H, min_frac=0.003):
    h, w = after.shape[:2]
    warped = cv2.warpPerspective(before, H, (w, h))
    valid = cv2.warpPerspective(np.full(before.shape[:2], 255, np.uint8), H, (w, h))
    valid = cv2.erode(valid, np.ones((15, 15), np.uint8))
    a = cv2.GaussianBlur(cv2.cvtColor(after, cv2.COLOR_BGR2LAB), (9, 9), 0).astype(np.int16)
    b = cv2.GaussianBlur(cv2.cvtColor(warped, cv2.COLOR_BGR2LAB), (9, 9), 0).astype(np.int16)
    diff = np.abs(a - b).sum(axis=2)
    diff[valid == 0] = 0
    mask = (diff > 70).astype(np.uint8) * 255
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((25, 25), np.uint8))
    cnts, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    boxes = [cv2.boundingRect(c) for c in cnts if cv2.contourArea(c) > min_frac * w * h]
    return boxes, mask


def iou(a, b):
    x0, y0, x1, y1 = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    inter = max(0, x1 - x0) * max(0, y1 - y0)
    ua = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / ua if ua > 0 else 0


def warp_box(box, H, w, h):
    x0, y0, x1, y1 = box[0] * w, box[1] * h, box[2] * w, box[3] * h
    pts = cv2.perspectiveTransform(np.float32([[[x0, y0]], [[x1, y0]], [[x1, y1]], [[x0, y1]]]), H).reshape(-1, 2)
    return (pts[:, 0].min() / w, pts[:, 1].min() / h, pts[:, 0].max() / w, pts[:, 1].max() / h)


def object_diff(bdet, adet, H, w, h):
    """Match detections of the same type by overlap (in the after frame). Returns (new, gone, kept)."""
    bw = [dict(d, abox=warp_box(d['bbox'], H, w, h) if H is not None else d['bbox']) for d in bdet]
    new, kept, used = [], [], set()
    for d in adet:
        best = max(((iou(d['bbox'], b['abox']), i) for i, b in enumerate(bw) if b['type'] == d['type'] and i not in used), default=(0, -1))
        if best[0] >= 0.2: used.add(best[1]); kept.append(d)
        else: new.append(d)
    gone = [b for i, b in enumerate(bw) if i not in used]
    return new, gone, kept


def ellipse(img, box, color, thick, label=None, dashed=False, placed=None):
    h, w = img.shape[:2]
    x0, y0, x1, y1 = box
    c = (int((x0 + x1) / 2 * w), int((y0 + y1) / 2 * h))
    ax = (max(12, int((x1 - x0) * w * 0.62)), max(12, int((y1 - y0) * h * 0.62)))
    if dashed:
        for a in range(0, 360, 20):
            cv2.ellipse(img, c, ax, 0, a, a + 10, color, thick, cv2.LINE_AA)
    else:
        cv2.ellipse(img, c, (ax[0] + 4, ax[1] + 4), 0, 0, 360, (0, 0, 0), thick + 4, cv2.LINE_AA)
        cv2.ellipse(img, c, ax, 0, 0, 360, color, thick, cv2.LINE_AA)
    if label:
        font, sc = cv2.FONT_HERSHEY_DUPLEX, max(0.5, w / 1400)
        (tw, th), _ = cv2.getTextSize(label, font, sc, 1)
        x, y = max(4, min(w - tw - 10, c[0] - tw // 2)), max(th + 8, c[1] - ax[1] - 10)
        if placed is not None:                      # stack labels so they never overlap
            def hits(yy): return any(not (x + tw + 6 < a or x - 6 > c2 or yy + 6 < b or yy - th - 6 > d) for a, b, c2, d in placed)
            while hits(y) and y > th + 8: y -= th + 12
            while hits(y): y += th + 12
            placed.append((x - 6, y - th - 6, x + tw + 6, y + 6))
            cv2.line(img, (c[0], c[1] - ax[1]), (min(max(c[0], x), x + tw), y + 6), color, 2, cv2.LINE_AA)
        cv2.rectangle(img, (x - 6, y - th - 6), (x + tw + 6, y + 6), color, -1)
        cv2.putText(img, label, (x, y), font, sc, (20, 20, 20), 1, cv2.LINE_AA)


def highlight(img, rect):
    x, y, w, h = rect
    over = img.copy()
    cv2.rectangle(over, (x, y), (x + w, y + h), YELLOW, -1)
    cv2.addWeighted(over, 0.22, img, 0.78, 0, img)
    H, W = img.shape[:2]
    ellipse(img, (x / W, y / H, (x + w) / W, (y + h) / H), YELLOW, 3)


# ---------------------------------------------------------------- report
def build(data: Path):
    frames = load_frames(data)
    pairs = group_frames(frames)
    out = data / 'reports' / time.strftime('%Y-%m-%d_%H-%M-%S')
    out.mkdir(parents=True, exist_ok=True)
    cards = []
    for k, (bf, af) in enumerate(pairs, 1):
        before, after = cv2.imread(str(bf['path'])), cv2.imread(str(af['path']))
        if before is None or after is None: continue
        h, w = after.shape[:2]
        bdet = ensure_boxes(bf, cv2.cvtColor(before, cv2.COLOR_BGR2RGB))
        adet = ensure_boxes(af, cv2.cvtColor(after, cv2.COLOR_BGR2RGB))
        H = align(before, after)
        regions = changed_regions(before, after, H)[0] if H is not None else []
        new, gone, kept = object_diff(bdet, adet, H, w, h)
        A, B = after.copy(), before.copy()
        for r in regions: highlight(A, r)
        for d in kept: ellipse(A, d['bbox'], WHITE, 1)
        la, lb = [], []
        for d in sorted(new, key=lambda d: -d['conf']): ellipse(A, d['bbox'], PINK, 4, f"NEW: {d['label']} {int(d['conf'] * 100)}%", placed=la)
        for d in gone: ellipse(B, d['bbox'], GREY, 3, f"GONE: {d['label']}", dashed=True, placed=lb)
        cv2.imwrite(str(out / f'pair{k}_before.jpg'), B, [cv2.IMWRITE_JPEG_QUALITY, 88])
        cv2.imwrite(str(out / f'pair{k}_after.jpg'), A, [cv2.IMWRITE_JPEG_QUALITY, 88])
        summary = []
        if new: summary.append(f"{len(new)} new: " + ', '.join(sorted({d['label'] for d in new})))
        if gone: summary.append(f"{len(gone)} gone: " + ', '.join(sorted({d['label'] for d in gone})))
        if regions: summary.append(f"{len(regions)} changed area(s)")
        if not summary: summary.append('no significant change')
        cards.append({'k': k, 'before': bf, 'after': af, 'summary': summary, 'aligned': H is not None,
                      'n_new': len(new), 'n_gone': len(gone), 'n_regions': len(regions)})
    (out / 'index.html').write_text(render(cards, len(frames)))
    return out


def fmt(ts): return time.strftime('%d %b %Y, %H:%M:%S', time.localtime(ts))


def render(cards, n_frames):
    rows = []
    for c in cards:
        b, a = c['before'], c['after']
        rows.append(f"""
<section class="card">
  <h2>Location {c['k']} <span class="tag">{'aligned' if c['aligned'] else 'not aligned: object comparison only'}</span></h2>
  <p class="meta"><a href="https://www.openstreetmap.org/?mlat={a['lat']:.6f}&mlon={a['lng']:.6f}#map=19/{a['lat']:.6f}/{a['lng']:.6f}" target="_blank">{a['lat']:.5f}, {a['lng']:.5f}</a>
   · heading {a['heading']:.0f}° · {html.escape('; '.join(c['summary']))}</p>
  <div class="pair">
    <figure><img src="pair{c['k']}_before.jpg"><figcaption><b>Before</b> · {fmt(b['ts'])}</figcaption></figure>
    <figure><img src="pair{c['k']}_after.jpg"><figcaption><b>After</b> · {fmt(a['ts'])}</figcaption></figure>
  </div>
</section>""")
    body = ''.join(rows) or '<p class="empty">No before/after pairs yet: the same spot needs photos from two different times.</p>'
    tot_new = sum(c['n_new'] for c in cards); tot_gone = sum(c['n_gone'] for c in cards); tot_reg = sum(c['n_regions'] for c in cards)
    return f"""<!doctype html><html><head><meta charset="utf-8"><title>GETUP! change report</title>
<style>
 body{{margin:0;background:#0A0B0D;color:#F3F4EF;font:15px system-ui,sans-serif}}
 header{{padding:28px 32px;background:linear-gradient(135deg,#FF2E86,#7B2CBF)}}
 h1{{margin:0;font-size:30px;font-style:italic}} header p{{margin:6px 0 0;opacity:.9}}
 .stats{{display:flex;gap:12px;padding:20px 32px}} .stats div{{background:#131519;border:1px solid #262A31;border-radius:12px;padding:12px 16px}} .stats b{{display:block;font-size:24px}}
 .legend{{padding:0 32px;color:#aaa}} .legend span{{display:inline-block;width:12px;height:12px;border-radius:50%;margin:0 6px 0 14px;vertical-align:middle}}
 .card{{margin:20px 32px;background:#131519;border:1px solid #262A31;border-radius:16px;padding:18px}}
 h2{{margin:0 0 4px;font-size:20px}} .tag{{font-size:11px;color:#aaa;border:1px solid #333;border-radius:999px;padding:2px 8px;margin-left:8px;vertical-align:middle}}
 .meta{{color:#aaa;margin:0 0 12px}} .meta a{{color:#FF5FA2}}
 .pair{{display:grid;grid-template-columns:1fr 1fr;gap:12px}} figure{{margin:0}} img{{width:100%;border-radius:10px;display:block}}
 figcaption{{color:#ccc;margin-top:6px;font-size:13px}} .empty{{padding:32px;color:#aaa}}
 @media print{{body{{background:#fff;color:#000}} .card{{break-inside:avoid;background:#fff;border-color:#ccc}}}}
</style></head><body>
<header><h1>GETUP! street change report</h1><p>Generated {time.strftime('%d %b %Y %H:%M')} from {n_frames} saved frames. People, cars and plates are blurred.</p></header>
<div class="stats"><div><b>{len(cards)}</b>locations compared</div><div><b>{tot_new}</b>new objects</div><div><b>{tot_gone}</b>objects gone</div><div><b>{tot_reg}</b>changed areas</div></div>
<p class="legend">On the <b>after</b> photo:<span style="background:#FF5FA2"></span>new object (circled)<span style="background:#FFC53D"></span>changed area (highlighted)<span style="background:#fff"></span>unchanged object &nbsp; On the <b>before</b> photo:<span style="background:#969696"></span>object that is gone</p>
{body}
</body></html>"""


if __name__ == '__main__':
    d = Path(os.environ.get('GETUP_DATA', Path.home() / 'GETUP-footage'))
    print(build(d) / 'index.html')
