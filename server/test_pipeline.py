import pipeline as P

PHONE = (37.7596, -122.4269)


class Clock:
    def __init__(self): self.t = 1_800_000_000.0
    def __call__(self): return self.t
    def tick(self, s): self.t += s


def test_localize_looking_down_is_close_and_ahead():
    lat, lng, d, unc = P.localize(PHONE, heading=0, pitch=-30, bbox=(0.45, 0.4, 0.55, 0.6))
    assert 1.5 < d < 4                      # 1.4 m / tan(30 deg) ~ 2.4 m
    assert lat > PHONE[0] and abs(lng - PHONE[1]) < 1e-5   # north = straight ahead


def test_localize_near_horizon_is_capped():
    *_, d, _ = P.localize(PHONE, heading=90, pitch=5, bbox=(0.4, 0.3, 0.6, 0.45))
    assert d == 25.0


def test_map_match_road_vs_sidewalk():
    road = {'id': 'way/1', 'tags': {'highway': 'residential', 'lanes': '2'},
            'coords': [P.offset(PHONE, 50, 180), P.offset(PHONE, 50, 0)]}       # north-south street through PHONE
    on_road = P.offset(PHONE, 2, 90)
    m = P.map_match(on_road, [road])
    assert m['kind'] == 'road' and m['lane'] == 1 and m['side'] == 'right'
    off_road = P.offset(PHONE, 6, 270)
    m2 = P.map_match(off_road, [road])
    assert m2['kind'] == 'sidewalk' and m2['side'] == 'left'
    assert P.map_match(P.offset(PHONE, 80, 90), [road]) is None


def test_single_device_stays_candidate_two_devices_validate():
    clk = Clock(); st = P.FeatureStore(now=clk)
    f, ev = st.add_observation('pothole', *PHONE, 0.6, 'phone-A')
    assert f.status == 'candidate' and [e['kind'] for e in ev] == ['created']
    clk.tick(60)
    f2, _ = st.add_observation('pothole', *P.offset(PHONE, 4, 30), 0.7, 'phone-A')   # same device again
    assert f2.id == f.id and f.status == 'candidate'
    clk.tick(60)
    f3, ev3 = st.add_observation('pothole', *P.offset(PHONE, 5, 200), 0.8, 'phone-B')
    assert f3.id == f.id and f.status == 'validated'
    assert [e['kind'] for e in ev3] == ['confirmed', 'validated']


def test_confirmations_outside_window_do_not_validate():
    clk = Clock(); st = P.FeatureStore(now=clk)
    st.add_observation('debris', *PHONE, 0.6, 'A')
    clk.tick(10)
    # make A's sighting old, then B reports: only 1 device inside the 72 h window
    f = next(iter(st.features.values())); f.devices['A'] -= 100 * 3600
    f2, _ = st.add_observation('debris', *PHONE, 0.6, 'B')
    assert f2.status == 'candidate'


def test_different_types_and_far_points_make_new_features():
    st = P.FeatureStore()
    st.add_observation('pothole', *PHONE, 0.6, 'A')
    st.add_observation('construction', *PHONE, 0.6, 'A')
    st.add_observation('pothole', *P.offset(PHONE, 40, 0), 0.6, 'A')
    assert len(st.features) == 3


def test_change_detection_against_osm():
    st = P.FeatureStore()
    osm = [{'id': 'node/9', 'lat': P.offset(PHONE, 10, 0)[0], 'lng': PHONE[1], 'tags': {'barrier': 'yes'}}]
    f, ev = st.add_observation('closure', *PHONE, 0.7, 'A', osm_features=osm)
    assert f.change == 'matched' and f.osm_ref == 'node/9' and ev[0]['change'] == 'matched'
    g, _ = st.add_observation('pothole', *PHONE, 0.7, 'A', osm_features=osm)
    assert g.change == 'new'                 # potholes aren't mapped in OSM
    far = {'id': 'node/10', 'lat': P.offset(PHONE, 300, 0)[0], 'lng': PHONE[1]}
    stale = st.stale_osm(osm + [far, {'id': 'node/11', 'lat': P.offset(PHONE, 15, 90)[0], 'lng': P.offset(PHONE, 15, 90)[1]}], [PHONE])
    assert [s['osm_id'] for s in stale] == ['node/11']   # scanned, unmatched; node/9 matched; node/10 not scanned


def test_lifecycle_ttl_and_misses():
    clk = Clock(); st = P.FeatureStore(now=clk)
    f, _ = st.add_observation('debris', *P.offset(PHONE, 10, 0), 0.7, 'A')
    for _ in range(P.GONE_AFTER_MISSES):
        st.register_miss(PHONE, heading=0, seen_types=set())
    assert f.status == 'probably_gone'
    g, _ = st.add_observation('construction', *P.offset(PHONE, 200, 90), 0.7, 'A')
    clk.tick(8 * 24 * 3600)
    ev = st.expire()
    assert g.status == 'probably_gone' and ev[0]['reason'] == 'ttl'


def test_geojson_and_events_shape():
    st = P.FeatureStore()
    st.add_observation('pothole', *PHONE, 0.6, 'A')
    fc = st.geojson()
    p = fc['features'][0]['properties']
    assert fc['type'] == 'FeatureCollection'
    for k in ('type', 'status', 'confidence', 'confirmations', 'first_seen', 'last_confirmed'):
        assert k in p
    e = st.events[0]
    for k in ('kind', 'type', 'geometry', 'ts', 'confidence', 'confirmations'):
        assert k in e


def test_dump_load_roundtrip():
    st = P.FeatureStore(); st.add_observation('pothole', *PHONE, 0.6, 'A')
    st2 = P.FeatureStore(); st2.load(st.dump())
    assert st2.geojson()['features'][0]['properties']['type'] == 'pothole'
