"""GETUP! laptop server: receives street frames from the phone, saves the footage,
detects street conditions, turns them into validated, map-matched, time-stamped features.

Run:  cd ~/getup-app/server && ./.venv/bin/uvicorn app:app --host 0.0.0.0 --port 8787
Footage + data:  ~/GETUP-footage   (override with GETUP_DATA)
"""
from __future__ import annotations
import io, json, os, queue, threading, time, uuid
from pathlib import Path
from fastapi import FastAPI, File, Form, UploadFile, Body
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps

import pipeline as P
import osm

DATA = Path(os.environ.get('GETUP_DATA', Path.home() / 'GETUP-footage'))
SAVE_RAW = os.environ.get('GETUP_SAVE_RAW') == '1'      # default: people / cars / plates blurred
DATA.mkdir(parents=True, exist_ok=True)
STORE_FILE = DATA / 'getup-store.json'

store = P.FeatureStore()
if STORE_FILE.exists():
    try: store.load(json.loads(STORE_FILE.read_text()))
    except Exception as e: print('could not load store:', e)
scanned: list[tuple[float, float]] = []
stats = {'frames': 0, 'detections': 0, 'reports': 0, 'last_frame': None}
lock = threading.Lock()
jobs: 'queue.Queue[tuple]' = queue.Queue(maxsize=200)

app = FastAPI(title='GETUP! street intelligence (prototype)')
(DATA / 'reports').mkdir(exist_ok=True)
app.mount('/reports', StaticFiles(directory=DATA / 'reports'), name='reports')


def persist():
    tmp = STORE_FILE.with_suffix('.tmp')
    tmp.write_text(json.dumps(store.dump()))
    tmp.replace(STORE_FILE)


def session_dir(meta):
    day = time.strftime('%Y-%m-%d', time.localtime(meta.get('ts', time.time() * 1000) / 1000))
    d = DATA / day / str(meta.get('session_id', 'unknown'))[:64]
    d.mkdir(parents=True, exist_ok=True)
    return d


def process(raw: bytes, meta: dict, fid: str):
    import detect
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert('RGB')
    img.thumbnail((1280, 1280))
    try:
        street, privacy = detect.detect(img)
    except Exception as e:                      # footage is still saved without detections
        print('detector unavailable:', repr(e)[:200]); street, privacy = [], []
    d = session_dir(meta)
    saved = img if SAVE_RAW else detect.blur_regions(img, privacy)
    path = d / f'frame_{int(meta.get("ts", time.time() * 1000))}_{fid[:6]}.jpg'
    saved.save(path, quality=85)

    phone = (float(meta['lat']), float(meta['lng']))
    heading, pitch = float(meta.get('heading') or 0), float(meta.get('pitch') or -20)
    ctx = osm.context(*phone)
    out = []
    with lock:
        for det in street:
            lat, lng, dist_m, unc = P.localize(phone, heading, pitch, det['bbox'])
            match = P.map_match((lat, lng), ctx['ways'])
            typ = det['type']
            if typ in ('debris', 'trash') and match and match['kind'] == 'sidewalk':
                typ = 'sidewalk_obstacle'
            f, events = store.add_observation(typ, lat, lng, det['conf'], meta.get('device_id', 'anon'),
                                              source='camera', match=match, osm_features=ctx['features'])
            out.append({'label': det['label'], 'type': typ, 'conf': round(det['conf'], 3), 'bbox': [round(v, 4) for v in det['bbox']], 'distance_m': round(dist_m, 1),
                        'uncertainty_m': round(unc, 1), 'lat': round(lat, 6), 'lng': round(lng, 6), 'match': match,
                        'feature_id': f.id, 'feature_status': f.status})
        store.register_miss(phone, heading, {o['type'] for o in out})
        store.expire()
        scanned.append(phone); del scanned[:-5000]
        stats['frames'] += 1; stats['detections'] += len(out); stats['last_frame'] = path.name
        persist()
    with open(d / 'frames.jsonl', 'a') as fh:   # per-session log next to the footage
        fh.write(json.dumps({'frame': path.name, 'meta': meta, 'blurred_regions': len(privacy), 'detections': out}) + '\n')


def worker():
    while True:
        raw, meta, fid = jobs.get()
        try:
            process(raw, meta, fid)
        except Exception as e:
            print('frame failed:', repr(e))
        finally:
            jobs.task_done()


threading.Thread(target=worker, daemon=True).start()


@app.get('/v1/health')
def health():
    return {'ok': True, 'data_dir': str(DATA), 'queue': jobs.qsize(), **stats, 'features': len(store.features)}


@app.post('/v1/frames', status_code=202)
async def frames(file: UploadFile = File(...), meta: str = Form(...)):
    m = json.loads(meta)
    if 'lat' not in m or 'lng' not in m:
        return JSONResponse({'error': 'lat/lng required'}, status_code=400)
    raw = await file.read()
    fid = str(uuid.uuid4())
    try:
        jobs.put_nowait((raw, m, fid))
    except queue.Full:
        return JSONResponse({'error': 'busy'}, status_code=503)
    return {'accepted': fid, 'queue': jobs.qsize()}


@app.post('/v1/observations')
def observations(o: dict = Body(...)):
    """Manual reports from the app (label + location + time, no image)."""
    lat, lng = float(o['lat']), float(o['lng'])
    ctx = osm.context(lat, lng)
    match = P.map_match((lat, lng), ctx['ways'])
    conf = {1: 0.6, 2: 0.75, 3: 0.9}.get(int(o.get('severity', 2)), 0.75)
    with lock:
        f, events = store.add_observation(o['category'], lat, lng, conf, o.get('device_id', 'anon'),
                                          source='report', match=match, osm_features=ctx['features'])
        stats['reports'] += 1
        persist()
    return {'feature_id': f.id, 'status': f.status, 'confirmations': f.confirmations(), 'events': events}


@app.get('/v1/features.geojson')
def features(status: str | None = None):
    with lock:
        store.expire()
        return store.geojson(status)


@app.get('/v1/events')
def events(since: str | None = None):
    """Event API: created / confirmed / validated / probably_gone, oldest first."""
    with lock:
        ev = store.events if not since else [e for e in store.events if e['ts'] > since]
        return {'events': ev[-1000:]}


@app.get('/v1/changes')
def changes():
    """Diff against the existing map: new + matched features, and OSM features that look stale."""
    with lock:
        fc = store.geojson()
        allosm, seen = [], set()
        for p in scanned[-500:]:
            for f in osm.context(*p)['features']:
                if f['id'] not in seen:
                    seen.add(f['id']); allosm.append(f)
        stale = store.stale_osm(allosm, scanned)
    return {'new': [f for f in fc['features'] if f['properties']['change'] == 'new'],
            'matched': [f for f in fc['features'] if f['properties']['change'] == 'matched'],
            'stale': stale}


@app.get('/v1/report')
def report():
    """Build a before/after change report from all saved footage and open it."""
    import importlib, report as R
    importlib.reload(R)   # pick up report tweaks without restarting
    with lock:
        out = R.build(DATA)
    return RedirectResponse(f'/reports/{out.name}/index.html')


@app.get('/', response_class=HTMLResponse)
def dashboard():
    return (Path(__file__).parent / 'dashboard.html').read_text()
