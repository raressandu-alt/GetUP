import { createZoneTracker } from '../src/zone';
import { offset } from '../src/core';

const C = { latitude: 37.7596, longitude: -122.4269 };
const Z = [{ id: 'a', center: C, radius: 50 }];
const at = m => offset(C, m, 90); // m metres east of the centre

function tracker(start = 0) {
  let t = start;
  const tr = createZoneTracker({ now: () => t });
  return { tr, tick: ms => { t += ms; } };
}

test('enters when inside the radius', () => {
  const { tr } = tracker();
  const r = tr.update(at(30), Z);
  expect(r.inside.id).toBe('a');
  expect(r.events).toEqual([{ type: 'enter', zone: Z[0] }]);
});

test('stays outside when beyond the radius', () => {
  const { tr } = tracker();
  const r = tr.update(at(55), Z);
  expect(r.inside).toBeNull();
  expect(r.events).toHaveLength(0);
});

test('hysteresis: between R and R+10 m keeps you inside', () => {
  const { tr, tick } = tracker();
  tr.update(at(40), Z); tick(10000);
  const r = tr.update(at(57), Z);   // outside R=50 but inside R+10
  expect(r.inside.id).toBe('a');
  expect(r.events).toHaveLength(0);
});

test('exits only past R+10 m', () => {
  const { tr, tick } = tracker();
  tr.update(at(40), Z); tick(10000);
  const r = tr.update(at(62), Z);
  expect(r.inside).toBeNull();
  expect(r.events.map(e => e.type)).toEqual(['exit']);
});

test('GPS jitter on the edge does not spam events', () => {
  const { tr, tick } = tracker();
  const types = [];
  for (const m of [49, 52, 48, 58, 51, 59, 47, 55]) { types.push(...tr.update(at(m), Z).events.map(e => e.type)); tick(1000); }
  expect(types).toEqual(['enter']);
});

test('cooldown suppresses a quick re-enter event but still tracks state', () => {
  const { tr, tick } = tracker();
  tr.update(at(10), Z); tick(1000);
  expect(tr.update(at(80), Z).events).toHaveLength(0); // exit within 8 s cooldown: silent
  tick(1000);
  const r = tr.update(at(10), Z);
  expect(r.inside.id).toBe('a');
  expect(r.events).toHaveLength(0);
  tick(9000);
  expect(tr.update(at(80), Z).events.map(e => e.type)).toEqual(['exit']);
});

test('picks the nearest zone when circles overlap', () => {
  const { tr } = tracker();
  const zones = [{ id: 'far', center: at(-30), radius: 60 }, { id: 'near', center: at(20), radius: 60 }];
  expect(tr.update(at(15), zones).inside.id).toBe('near');
});

test('collected zone disappears: leaves silently', () => {
  const { tr } = tracker();
  tr.update(at(10), Z);
  const r = tr.update(at(10), []);
  expect(r.inside).toBeNull();
  expect(r.events).toHaveLength(0);
});
