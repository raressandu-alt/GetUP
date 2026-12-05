"""OpenStreetMap context via Overpass: street geometry (for map matching) and
mapped construction / barrier features (for change detection). Cached per ~300 m tile."""
from __future__ import annotations
import json, math, os, time, urllib.parse, urllib.request

CACHE = {}
TILE = 0.003
OVERPASS = 'https://overpass-api.de/api/interpreter'


def _tile(lat, lng):
    return (math.floor(lat / TILE), math.floor(lng / TILE))


def _query(q, timeout=20):
    data = urllib.parse.urlencode({'data': q}).encode()
    req = urllib.request.Request(OVERPASS, data=data, headers={'User-Agent': 'getup-prototype/0.1'})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def context(lat, lng):
    """{'ways': [...], 'features': [...]} around the point. Empty lists if Overpass is unreachable."""
    key = _tile(lat, lng)
    hit = CACHE.get(key)
    if hit and time.time() - hit[0] < 6 * 3600:
        return hit[1]
    s, w = key[0] * TILE - TILE, key[1] * TILE - TILE
    bbox = f'{s:.5f},{w:.5f},{s + 3 * TILE:.5f},{w + 3 * TILE:.5f}'
    q = f'''[out:json][timeout:15];
(way["highway"]({bbox});
 node["barrier"]({bbox}); way["barrier"]({bbox});
 way["highway"="construction"]({bbox}); node["construction"]({bbox}); way["construction"]({bbox}););
out geom tags;'''
    ways, feats = [], []
    try:
        js = _query(q)
        for e in js.get('elements', []):
            tags = e.get('tags', {})
            if e['type'] == 'way' and 'geometry' in e:
                coords = [(g['lat'], g['lon']) for g in e['geometry']]
                if 'highway' in tags and tags.get('highway') != 'construction':
                    ways.append({'id': f"way/{e['id']}", 'tags': tags, 'coords': coords})
                if 'barrier' in tags or tags.get('highway') == 'construction' or 'construction' in tags:
                    c = coords[len(coords) // 2]
                    feats.append({'id': f"way/{e['id']}", 'lat': c[0], 'lng': c[1], 'tags': tags})
            elif e['type'] == 'node':
                feats.append({'id': f"node/{e['id']}", 'lat': e['lat'], 'lng': e['lon'], 'tags': tags})
    except Exception as ex:  # offline / rate limited: matching just degrades
        print('overpass unavailable:', ex)
        return {'ways': [], 'features': []}
    res = {'ways': ways, 'features': feats}
    CACHE[key] = (time.time(), res)
    return res
