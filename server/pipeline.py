"""GETUP! street-intelligence pipeline: pure logic, no I/O (unit-testable).

raw detection (type, bbox, confidence) + phone pose (GPS, heading, pitch)
  -> localize()      : ground position of the object
  -> map_match()     : nearest OSM way -> road / sidewalk, side, lane
  -> FeatureStore    : multi-user confirmation, lifecycle, change detection, events
"""
from __future__ import annotations
import math, time, uuid
from dataclasses import dataclass, field, asdict

EARTH = 6371000.0
CAMERA_HEIGHT_M = 1.4          # phone held at chest height, filming the street
HFOV, VFOV = 49.0, 63.0        # typical phone main camera, portrait (degrees)

# --- categories -----------------------------------------------------------------
# detector prompt -> GETUP category
PROMPTS = {
    'pothole': 'pothole', 'crack in asphalt': 'road_damage',
    'traffic cone': 'construction', 'construction sign': 'construction', 'construction fence': 'construction',
    'scaffolding': 'construction', 'excavator': 'construction',
    'road barrier': 'closure', 'road closed sign': 'closure',
    'fallen tree': 'debris', 'debris on road': 'debris', 'trash pile': 'sidewalk_obstacle',
    'flooded street': 'flooding', 'snow pile': 'snow_ice',
}
PRIVACY_PROMPTS = ['person', 'face', 'car', 'license plate']   # blurred in saved footage, never reported
CLUSTER_RADIUS_M = {'construction': 25, 'closure': 25, 'default': 12}
TTL_HOURS = {'pothole': 24 * 30, 'road_damage': 24 * 60, 'construction': 24 * 7, 'closure': 48,
             'debris': 24, 'sidewalk_obstacle': 48, 'flooding': 24, 'snow_ice': 48, 'event': 12}
MIN_CONFIRMATIONS = 2          # distinct devices
VALIDATION_WINDOW_H = 72       # ... within this window
GONE_AFTER_MISSES = 3          # scans of the spot without seeing it -> probably gone
OSM_MATCHABLE = {'construction', 'closure'}


# --- geo ------------------------------------------------------------------------
def dist(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    s = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * EARTH * math.asin(math.sqrt(s))

def bearing(a, b):
    la1, la2, dl = math.radians(a[0]), math.radians(b[0]), math.radians(b[1] - a[1])
    y = math.sin(dl) * math.cos(la2)
    x = math.cos(la1) * math.sin(la2) - math.sin(la1) * math.cos(la2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360) % 360

def offset(p, meters, brg):
    d, t = meters / EARTH, math.radians(brg)
    la1, lo1 = math.radians(p[0]), math.radians(p[1])
    la2 = math.asin(math.sin(la1) * math.cos(d) + math.cos(la1) * math.sin(d) * math.cos(t))
    lo2 = lo1 + math.atan2(math.sin(t) * math.sin(d) * math.cos(la1), math.cos(d) - math.sin(la1) * math.sin(la2))
    return (math.degrees(la2), math.degrees(lo2))

def _xy(p, origin):
    """local metres (east, north) relative to origin"""
    return ((p[1] - origin[1]) * 111320 * math.cos(math.radians(origin[0])), (p[0] - origin[0]) * 110540)


# --- 1. localize ----------------------------------------------------------------
def localize(phone, heading, pitch, bbox, h=CAMERA_HEIGHT_M):
    """Ground position of an object seen in a frame.
    phone=(lat,lng); heading=compass deg of the camera; pitch=deg (negative = looking down);
    bbox=(x0,y0,x1,y1) normalised 0..1, y down. Uses the bottom-centre of the box (where it touches the ground).
    Returns (lat, lng, distance_m, uncertainty_m)."""
    x0, y0, x1, y1 = bbox
    cx, yb = (x0 + x1) / 2, y1
    brg = (heading + (cx - 0.5) * HFOV) % 360
    depression = -pitch + (yb - 0.5) * VFOV          # degrees below the horizon
    if depression <= 2:
        d = 25.0
    else:
        d = h / math.tan(math.radians(depression))
    d = max(1.0, min(30.0, d))
    unc = 2 + 0.15 * d                               # grows with distance
    lat, lng = offset(phone, d, brg)
    return lat, lng, d, unc


# --- 2. map matching --------------------------------------------------------------
SIDEWALK = {'footway', 'path', 'pedestrian', 'steps', 'cycleway'}

def map_match(pt, ways, max_d=30.0):
    """ways: [{'id', 'tags': {...}, 'coords': [(lat,lng),...]}].
    Returns {'way_id','kind','side','lane','offset_m','name'} or None."""
    best = None
    for w in ways:
        cs = w['coords']
        for a, b in zip(cs, cs[1:]):
            ax, ay = _xy(a, pt); bx, by = _xy(b, pt)
            dx, dy = bx - ax, by - ay
            L2 = dx * dx + dy * dy or 1e-9
            t = max(0.0, min(1.0, -(ax * dx + ay * dy) / L2))
            px, py = ax + t * dx, ay + t * dy
            d = math.hypot(px, py)
            if best is None or d < best[0]:
                cross = dx * (0 - ay) - dy * (0 - ax)      # >0: point left of the way's direction
                best = (d, w, 'left' if cross > 0 else 'right')
    if not best or best[0] > max_d:
        return None
    d, w, side = best
    tags = w.get('tags', {})
    hw = tags.get('highway', '')
    kind = 'sidewalk' if hw in SIDEWALK or tags.get('footway') == 'sidewalk' else 'road'
    lane = None
    if kind == 'road':
        try: lanes = int(str(tags.get('lanes', '2')).split(';')[0])
        except ValueError: lanes = 2
        half = lanes / 2 if tags.get('oneway') != 'yes' else lanes
        lane_w = 3.2
        if d > half * lane_w + 1.0:
            kind = 'sidewalk'                          # beyond the carriageway edge
        else:
            lane = min(max(1, math.ceil(d / lane_w)), max(1, int(half)))
    return {'way_id': w['id'], 'kind': kind, 'side': side, 'lane': lane, 'offset_m': round(d, 1), 'name': tags.get('name')}


# --- 3-6. features, validation, lifecycle, change detection ----------------------
def iso(t):
    return time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(t))

@dataclass
class Feature:
    id: str
    type: str
    lat: float
    lng: float
    first_seen: float
    last_confirmed: float
    devices: dict = field(default_factory=dict)     # device_id -> last seen ts
    n_obs: int = 0
    conf: float = 0.0
    misses: int = 0
    status: str = 'candidate'                         # candidate | validated | probably_gone
    change: str = 'new'                               # new | matched (exists in OSM)
    osm_ref: str | None = None
    match: dict | None = None
    sources: dict = field(default_factory=dict)       # camera / report counts

    def confirmations(self, now=None, window_h=VALIDATION_WINDOW_H):
        now = now or time.time()
        return sum(1 for t in self.devices.values() if now - t <= window_h * 3600)


class FeatureStore:
    """In-memory store with an event log. app.py persists it to SQLite."""
    def __init__(self, now=time.time):
        self.features: dict[str, Feature] = {}
        self.events: list[dict] = []
        self.now = now

    def _emit(self, kind, f, **extra):
        e = {'id': str(uuid.uuid4()), 'ts': iso(self.now()), 'kind': kind, 'feature_id': f.id, 'type': f.type,
             'geometry': {'type': 'Point', 'coordinates': [round(f.lng, 6), round(f.lat, 6)]},
             'confidence': round(f.conf, 3), 'confirmations': f.confirmations(self.now()), **extra}
        self.events.append(e)
        return e

    def nearest(self, typ, lat, lng):
        r = CLUSTER_RADIUS_M.get(typ, CLUSTER_RADIUS_M['default'])
        best = None
        for f in self.features.values():
            if f.type != typ or f.status == 'probably_gone':
                continue
            d = dist((lat, lng), (f.lat, f.lng))
            if d <= r and (best is None or d < best[0]):
                best = (d, f)
        return best[1] if best else None

    def add_observation(self, typ, lat, lng, conf, device_id, source='camera', match=None, osm_features=()):
        """Returns (feature, [events])."""
        now = self.now()
        f = self.nearest(typ, lat, lng)
        out = []
        if f is None:
            f = Feature(id=str(uuid.uuid4()), type=typ, lat=lat, lng=lng, first_seen=now, last_confirmed=now, match=match)
            # change detection against the existing map (OSM)
            if typ in OSM_MATCHABLE:
                for o in osm_features:
                    if dist((lat, lng), (o['lat'], o['lng'])) <= 25:
                        f.change, f.osm_ref = 'matched', o['id']
                        break
            self.features[f.id] = f
            f.devices[device_id] = now; f.n_obs = 1; f.conf = conf
            f.sources[source] = 1
            out.append(self._emit('created', f, change=f.change))
        else:
            # running weighted average of position (higher confidence pulls harder)
            w = conf / (f.conf * f.n_obs + conf)
            f.lat += (lat - f.lat) * w; f.lng += (lng - f.lng) * w
            f.conf = (f.conf * f.n_obs + conf) / (f.n_obs + 1)
            f.n_obs += 1; f.misses = 0; f.last_confirmed = now
            f.devices[device_id] = now
            f.sources[source] = f.sources.get(source, 0) + 1
            if match and not f.match: f.match = match
            out.append(self._emit('confirmed', f))
        if f.status == 'candidate' and f.confirmations(now) >= MIN_CONFIRMATIONS:
            f.status = 'validated'
            out.append(self._emit('validated', f))
        return f, out

    def register_miss(self, phone, heading, seen_types, max_d=20.0):
        """A frame looked at a spot and did not see a known feature: negative evidence."""
        out = []
        for f in self.features.values():
            if f.status == 'probably_gone' or f.type in seen_types:
                continue
            d = dist(phone, (f.lat, f.lng))
            if 3 <= d <= max_d and abs((bearing(phone, (f.lat, f.lng)) - heading + 540) % 360 - 180) <= HFOV / 2:
                f.misses += 1
                if f.misses >= GONE_AFTER_MISSES:
                    f.status = 'probably_gone'
                    out.append(self._emit('probably_gone', f, reason='not seen in recent scans'))
        return out

    def expire(self):
        """TTL per type: features not reconfirmed in time become probably_gone."""
        now, out = self.now(), []
        for f in self.features.values():
            if f.status != 'probably_gone' and now - f.last_confirmed > TTL_HOURS.get(f.type, 72) * 3600:
                f.status = 'probably_gone'
                out.append(self._emit('probably_gone', f, reason='ttl'))
        return out

    def stale_osm(self, osm_features, scanned_points, radius=30.0):
        """OSM construction/barrier features inside scanned areas that nobody observed -> stale in the old map."""
        res = []
        for o in osm_features:
            p = (o['lat'], o['lng'])
            if not any(dist(p, s) <= radius for s in scanned_points):
                continue
            if any(f.osm_ref == o['id'] and f.status != 'probably_gone' for f in self.features.values()):
                continue
            res.append({'osm_id': o['id'], 'lat': o['lat'], 'lng': o['lng'], 'tags': o.get('tags', {}), 'change': 'stale'})
        return res

    def geojson(self, status=None):
        now = self.now()
        feats = []
        for f in self.features.values():
            if status and f.status != status:
                continue
            feats.append({'type': 'Feature', 'id': f.id,
                          'geometry': {'type': 'Point', 'coordinates': [round(f.lng, 6), round(f.lat, 6)]},
                          'properties': {'type': f.type, 'status': f.status, 'change': f.change, 'osm_ref': f.osm_ref,
                                         'confidence': round(f.conf, 3), 'confirmations': f.confirmations(now),
                                         'observations': f.n_obs, 'first_seen': iso(f.first_seen),
                                         'last_confirmed': iso(f.last_confirmed), 'match': f.match, 'sources': f.sources}})
        return {'type': 'FeatureCollection', 'features': feats}

    # persistence helpers
    def dump(self):
        return {'features': [asdict(f) for f in self.features.values()], 'events': self.events}

    def load(self, data):
        self.features = {d['id']: Feature(**d) for d in data.get('features', [])}
        self.events = data.get('events', [])
