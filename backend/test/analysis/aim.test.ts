import { test } from "node:test";
import assert from "node:assert/strict";
import {
  WEAPON_CLASS,
  MAX_SPEED,
  weaponClass,
  fireNamesFor,
  viewAngleDeg,
  collectAimSamples,
  shotPass,
  engagements,
  emptySamples,
  matchAim,
  summarizeAim,
  type AimSamples,
} from "../../src/analysis/aim";
import { aimMatch, hurt, kill, shot, sighting, sec, ME, MATE, E1, E2 } from "../helpers/match-builders";

test("TS-110: weapon class mapping and aliases", () => {
  const firearms = [
    "ak47",
    "m4a1",
    "m4a1_silencer",
    "awp",
    "ssg08",
    "usp_silencer",
    "hkp2000",
    "deagle",
    "revolver",
    "mp9",
    "nova",
    "negev",
    "scar20",
  ];
  assert.deepEqual(firearms.map(weaponClass), [
    "rifle",
    "rifle",
    "rifle",
    "sniper",
    "sniper",
    "pistol",
    "pistol",
    "pistol",
    "pistol",
    "smg",
    "other",
    "other",
    "other",
  ]);
  for (const n of [
    "knife",
    "knife_t",
    "knife_stiletto",
    "hegrenade",
    "flashbang",
    "smokegrenade",
    "molotov",
    "inferno",
    "c4",
    "planted_c4",
    "taser",
    "world",
    "unknown",
    "toString",
    "",
  ]) {
    assert.equal(weaponClass(n), null, n);
  }
  assert.deepEqual(fireNamesFor("m4a1"), ["m4a1", "m4a1_silencer"]);
  assert.deepEqual(fireNamesFor("hkp2000"), ["hkp2000", "usp_silencer"]);
  assert.deepEqual(fireNamesFor("deagle"), ["deagle", "revolver"]);
  assert.deepEqual(fireNamesFor("ak47"), ["ak47"]);
  for (const k of Object.keys(WEAPON_CLASS)) {
    assert.ok(typeof MAX_SPEED[k] === "number" && MAX_SPEED[k] > 0, k);
  }
});

test("TS-111: view-angle helper", () => {
  const a = (pitch: number, yaw: number) => ({ pitch, yaw });
  const near = (x: number, y: number) =>
    assert.ok(Math.abs(x - y) < 0.001, `${x} vs ${y}`);
  near(viewAngleDeg(a(0, 0), a(0, 0)), 0);
  near(viewAngleDeg(a(0, 0), a(0, 90)), 90);
  near(viewAngleDeg(a(0, 359), a(0, 1)), 2);
  near(viewAngleDeg(a(0, -179), a(0, 179)), 2);
  near(viewAngleDeg(a(10, 30), a(-5, 30)), 15);
  near(viewAngleDeg(a(0, 0), a(0, 180)), 180);
  near(viewAngleDeg(a(0, 90), a(0, 0)), 90);
});

// A window over the whole round so every shot below is "in sight".
const wide = [sighting({ player: ME, enemy: E1, start: 0, end: sec(60) })];

test("TS-114: accuracy and hits", () => {
  const w = (weapon: string, ticks: number[]) => ticks.map((t) => shot({ tick: t, shooter: ME, weapon }));
  const m = aimMatch({
    sightings: wide,
    shots: [...w("ak47", [100, 120, 140, 400, 500]), ...w("nova", [200]), ...w("m4a1_silencer", [700])],
    hurts: [
      hurt({ tick: 100, attacker: ME, victim: E1 }),
      hurt({ tick: 122, attacker: ME, victim: E1 }),
      hurt({ tick: 143, attacker: ME, victim: E1 }),
      ...[0, 0, 0].map(() => hurt({ tick: 200, attacker: ME, victim: E1, weapon: "nova" })),
      hurt({ tick: 400, attacker: ME, victim: E1 }),
      hurt({ tick: 400, attacker: ME, victim: E2 }),
      hurt({ tick: 500, attacker: ME, victim: MATE }),
      hurt({ tick: 600, attacker: ME, victim: E2, weapon: "hegrenade" }),
      hurt({ tick: 700, attacker: ME, victim: E1, weapon: "m4a1" }),
    ],
  });
  const s = summarizeAim([collectAimSamples(m, ME)]);
  assert.deepEqual(s.overall.accuracy, { hits: 5, shots: 7, pct: 71 });
  assert.deepEqual(s.byClass.rifle?.accuracy, { hits: 4, shots: 6, pct: 67 });
  assert.deepEqual(s.byClass.other?.accuracy, { hits: 1, shots: 1, pct: null });
  // Intended: the same shots with no sighting window are not in sight, so shots is 0.
  assert.equal(collectAimSamples({ ...m, sightings: [] }, ME).shots.length, 0);
});

test("TS-115: counter-strafing", () => {
  const m = aimMatch({
    sightings: wide,
    shots: [
      shot({ tick: sec(1), shooter: ME, speed: 20 }),
      shot({ tick: sec(2), shooter: ME, speed: 200 }),
      shot({ tick: sec(2) + 10, shooter: ME, speed: 10 }),
      shot({ tick: sec(5), shooter: ME, speed: 50 }),
    ],
  });
  const c = collectAimSamples(m, ME).counted;
  assert.deepEqual(c.map((x) => x.strafed), [true, false, true, true]);
  assert.deepEqual(summarizeAim([collectAimSamples(m, ME)]).overall.counterStrafe, {
    n: 4,
    pct: 75,
    medianSpeed: 35,
  });
});

test("TS-115b: implausible speeds (position jumps) are not counted", () => {
  const m = aimMatch({
    sightings: wide,
    shots: [
      shot({ tick: sec(1), shooter: ME, speed: 20 }),
      shot({ tick: sec(3), shooter: ME, speed: 5000 }),
      shot({ tick: sec(5), shooter: ME, speed: 200 }),
    ],
  });
  assert.deepEqual(collectAimSamples(m, ME).counted.map((x) => x.speed), [20, 200]);
});

const mk = (tick: number, victim: string, extra: object = {}, round = 1) =>
  kill({ tick, victim, attacker: ME, round, attackerSide: "T", victimSide: "CT", ...extra });
test("TS-120: non-weapon and team damage ignored", () => {
  const m = aimMatch({
    sightings: wide,
    shots: [
      shot({ tick: sec(1) + 64, shooter: ME }),
      shot({ tick: sec(10), shooter: ME }),
    ],
    hurts: [
      hurt({ tick: sec(1), attacker: ME, victim: E1, weapon: "hegrenade" }),
      hurt({ tick: sec(1) + 5, attacker: ME, victim: E1, weapon: "inferno" }),
      hurt({ tick: sec(1) + 10, attacker: null, victim: E1, weapon: "world" }),
      hurt({ tick: sec(1) + 64, attacker: ME, victim: E1 }),
      hurt({ tick: sec(10), attacker: ME, victim: MATE }),
    ],
    kills: [mk(sec(1) + 64, E1), mk(sec(10) + 10, MATE, { victimSide: "T" })],
  });
  const s = collectAimSamples(m, ME);
  assert.equal(s.placement.length, 1);
  assert.equal(engagements(m, ME, shotPass(m, ME)).length, 1);
  assert.deepEqual(summarizeAim([s]).overall.accuracy, { hits: 1, shots: 2, pct: null });
});

test("TS-122: engagement splitting, both directions, multiple enemies, late joiner", () => {
  const m = aimMatch(
    {
      hurts: [
        hurt({ tick: sec(1), attacker: ME, victim: E1 }),
        hurt({ tick: sec(11), attacker: ME, victim: E1 }),
        hurt({ tick: sec(30), attacker: ME, victim: E1 }),
        hurt({ tick: sec(30) + 4, attacker: ME, victim: E2 }),
        hurt({ tick: sec(50), attacker: E2, victim: ME }),
        hurt({ tick: sec(51), attacker: ME, victim: E2 }),
        hurt({ tick: sec(60), attacker: E1, victim: ME }),
        hurt({ tick: sec(5), attacker: ME, victim: E2, round: 2 }),
      ],
      kills: [
        mk(sec(11) + 16, E1),
        mk(sec(30) + 32, E1),
        mk(sec(30) + 36, E2),
        mk(sec(51) + 32, E2),
        mk(sec(5) + 32, E2, {}, 2),
      ],
    },
    2,
  );
  m.rounds[1].players = m.rounds[1].players.filter((p) => p.steamId !== E2);
  const killed = engagements(m, ME, shotPass(m, ME)).filter(
    (e) => e.kill?.attacker === ME && e.firstHurt,
  );
  const gaps = killed.map((e) => e.kill!.tick - e.firstHurt!.tick).sort((a, b) => a - b);
  assert.deepEqual(gaps.map((t) => (t / 64) * 1000), [250, 500, 500, 500]);
});

test("TS-203: metrics, pooling, minimum samples, empty, keys", () => {
  const mkS = (ttd: number[], hits: number, shots: number): AimSamples => ({
    ...emptySamples(),
    ttd: ttd.map((ms) => ({ ms, cls: "rifle" as const })),
    shots: Array.from({ length: shots }, (_, i) => ({ hit: i < hits, cls: "rifle" as const })),
  });
  const s = summarizeAim([mkS([100, 100, 100], 1, 10), mkS([500, 500, 500, 500, 500], 30, 100)]);
  assert.equal(s.overall.ttd.ms, 500);
  assert.deepEqual(s.overall.accuracy, { hits: 31, shots: 110, pct: 28 });

  assert.deepEqual(summarizeAim([mkS([100, 300], 0, 0)]).overall.ttd, { ms: null, n: 2 });
  const deg = (xs: number[]): AimSamples => ({
    ...emptySamples(),
    placement: xs.map((d) => ({ deg: d, cls: "rifle" as const })),
  });
  assert.deepEqual(summarizeAim([deg([1.04, 2.06, 3.0])]).overall.placement, { deg: 2.1, n: 3 });

  const empty = {
    overall: {
      placement: { deg: null, n: 0 },
      ttd: { ms: null, n: 0 },
      accuracy: { pct: null, hits: 0, shots: 0 },
      sprayAccuracy: { pct: null, hits: 0, shots: 0 },
      headAccuracy: { pct: null, head: 0, hits: 0 },
      counterStrafe: { pct: null, medianSpeed: null, n: 0 },
    },
    byClass: {},
  };
  const e = summarizeAim([]);
  assert.deepEqual(e, empty);
  assert.deepEqual(Object.keys(e.overall), Object.keys(empty.overall));
  assert.deepEqual(Object.keys(emptySamples()).sort(), [
    "counted",
    "hits",
    "placement",
    "shots",
    "spray",
    "ttd",
  ]);

  const only = summarizeAim([{ ...emptySamples(), hits: [{ head: true, cls: "smg" as const }] }]);
  assert.deepEqual(only.byClass.smg?.headAccuracy, { pct: null, head: 1, hits: 1 });
  assert.deepEqual(Object.keys(only.byClass), ["smg"]);
});

test("TS-204: matchAim states and mapData", () => {
  const shots = (id: string) => [10, 20, 30].map((t) => shot({ tick: sec(t), shooter: id }));
  const sights = [ME, MATE, E1, E2].map((id) =>
    sighting({ player: id, enemy: id === ME ? E1 : ME, start: 0, end: sec(40) }),
  );
  const m = aimMatch({
    geometryId: "g",
    sightings: sights,
    shots: [ME, MATE, E1, E2].flatMap(shots),
    hurts: [10, 20, 30].map((t) => hurt({ tick: sec(t), attacker: ME, victim: E1 })),
  });
  const r = matchAim(m, ME);
  assert.equal(r.status, "ready");
  assert.equal(r.mapData, true);
  assert.equal(r.players.length, 4);
  assert.equal(r.players.find((p) => p.steamId === ME)?.aim.accuracy.pct, 100);
  assert.deepEqual(r.match?.accuracy, { hits: 3, shots: 12, pct: 25 });
  assert.equal(r.viewed?.overall.accuracy.pct, 100);
  const keys = ["placement", "ttd", "accuracy", "sprayAccuracy", "headAccuracy", "counterStrafe"];
  assert.deepEqual(Object.keys(r.viewed!.overall), keys);
  assert.deepEqual(Object.keys(r.match!), keys);
  assert.deepEqual(Object.keys(r.players[0].aim), keys);

  const n = matchAim(m, "nobody");
  assert.equal(n.viewed, null);
  assert.equal(n.players.length, 4);
  assert.deepEqual(n.match, r.match);

  const re = { steamId: ME, status: "reanalysing", mapData: true, viewed: null, players: [], match: null };
  assert.deepEqual(matchAim({ ...m, version: 3 }, ME), re);
  assert.deepEqual(matchAim({ ...m, shots: undefined } as never, ME), re);

  const headShots = [40, 41, 42].map((t) => shot({ tick: sec(t), shooter: ME }));
  const off = matchAim(
    {
      ...m,
      geometryId: null,
      shots: [...m.shots, ...headShots],
      hurts: [
        ...m.hurts,
        ...[40, 41, 42].map((t) =>
          hurt({ tick: sec(t), attacker: ME, victim: E1, hitgroup: "head" }),
        ),
      ],
    },
    ME,
  );
  assert.equal(off.mapData, false);
  const o = off.viewed!.overall;
  assert.deepEqual(o.placement, { deg: null, n: 0 });
  assert.deepEqual(o.ttd, { ms: null, n: 0 });
  assert.deepEqual(o.accuracy, { pct: null, hits: 0, shots: 0 });
  assert.deepEqual(o.sprayAccuracy, { pct: null, hits: 0, shots: 0 });
  assert.deepEqual(o.counterStrafe, { pct: null, medianSpeed: null, n: 0 });
  assert.deepEqual(o.headAccuracy, { pct: 50, head: 3, hits: 6 });
});


const placement = (m: ReturnType<typeof aimMatch>) =>
  collectAimSamples(m, ME).placement.map((x) => x.deg);

/** Round `round` of a 7-round match: a shot and a hurt at each tick (ME to E1), and the given spans. */
const fight = (
  round: number,
  spans: [number, number][],
  hurtTicks: number[],
  opts: { yaw?: number; weapon?: string; kills?: ReturnType<typeof kill>[]; blinds?: object[] } = {},
) => {
  const base = round * 100000;
  return aimMatch(
    {
      sightings: spans.map(([s, e]) =>
        sighting({ player: ME, enemy: E1, start: base + s, end: base + e, round, yaw: 0, ...(opts.weapon ? { weapon: opts.weapon } : {}) }),
      ),
      shots: hurtTicks.map((t) => shot({ tick: base + t, shooter: ME, yaw: opts.yaw ?? 0, round })),
      hurts: hurtTicks.map((t) => hurt({ tick: base + t, attacker: ME, victim: E1, round })),
      kills: (opts.kills ?? []).map((k) => ({ ...k, tick: base + k.tick, round })),
      blinds: (opts.blinds ?? []).map((b: any) => ({ ...b, tick: base + b.tick, round })) as never,
    },
    7,
  );
};

test("TS-201: first sight (rule A) and time to damage", () => {
  // (a) one span, a hit 500 ms after it starts
  const a = fight(1, [[sec(1), sec(1) + 40]], [sec(1) + 32], { yaw: 8 });
  const sa = collectAimSamples(a, ME);
  assert.deepEqual(sa.ttd.map((x) => x.ms), [500]);
  assert.equal(sa.placement.length, 1);
  assert.equal(Math.round(sa.placement[0].deg * 10) / 10, 8);
  assert.equal(sa.ttd[0].cls, "rifle");
  assert.equal(sa.placement[0].cls, "rifle");

  // (b) the span ended more than 3 s before the hurt
  const b = collectAimSamples(fight(2, [[sec(5), sec(5) + 10]], [sec(9)]), ME);
  assert.deepEqual([b.ttd.length, b.placement.length], [0, 0]);

  // (c) exactly 1000 ms: no ttd sample (and not counted in n), placement still counts
  const c = collectAimSamples(fight(3, [[sec(10), sec(10) + 10]], [sec(11)]), ME);
  assert.deepEqual([c.ttd.length, c.placement.length], [0, 1]);
  assert.deepEqual(summarizeAim([c]).overall.ttd, { ms: null, n: 0 });

  // (d) a second engagement 4 s into the same span is too slow for ttd but still has placement
  const d = collectAimSamples(
    fight(4, [[sec(20), sec(26)]], [sec(20) + 16, sec(24)]),
    ME,
  );
  assert.deepEqual(d.ttd.map((x) => x.ms), [250]);
  assert.equal(d.placement.length, 2);

  // (e) rule A takes the latest span that started before the hurt (rule B would give 750 ms)
  const e = collectAimSamples(
    fight(5, [[sec(30), sec(30) + 13], [sec(30) + 32, sec(30) + 64]], [sec(30) + 48]),
    ME,
  );
  assert.deepEqual(e.ttd.map((x) => x.ms), [250]);

  // (f) the span starts after the hurt
  const f = collectAimSamples(fight(6, [[sec(40) + 10, sec(40) + 30]], [sec(40)]), ME);
  assert.deepEqual([f.ttd.length, f.placement.length], [0, 0]);

  // (g) no span
  const g = collectAimSamples(fight(7, [], [sec(50)]), ME);
  assert.deepEqual([g.ttd.length, g.placement.length], [0, 0]);

  // no geometry: every sight-based sample is skipped
  const none = collectAimSamples({ ...a, geometryId: null }, ME);
  assert.deepEqual([none.ttd.length, none.placement.length], [0, 0]);
  assert.deepEqual(placement(a).length, 1);
});

test("TS-202: skip rules", () => {
  const span: [number, number][] = [[sec(1), sec(1) + 40]];
  const hurtAt = [sec(1) + 32];
  const myKill = (extra: object = {}) => [mk(sec(1) + 40, E1, extra)];
  const counts = (m: ReturnType<typeof aimMatch>) => {
    const s = collectAimSamples(m, ME);
    return [s.placement.length, s.ttd.length];
  };
  assert.deepEqual(counts(fight(1, span, hurtAt, { kills: myKill() })), [1, 1]);
  assert.deepEqual(counts(fight(1, span, hurtAt, { kills: myKill(), weapon: "knife" })), [0, 0]);
  assert.deepEqual(counts(fight(1, span, hurtAt, { kills: myKill(), weapon: "AK-47" })), [1, 1]);
  const blind = { attacker: E1, victim: ME, duration: 1, tick: sec(1) - 10 };
  assert.deepEqual(counts(fight(1, span, hurtAt, { kills: myKill(), blinds: [blind] })), [0, 0]);
  assert.deepEqual(counts(fight(1, span, hurtAt, { kills: myKill({ wallbang: true }) })), [0, 0]);
  assert.deepEqual(counts(fight(1, span, hurtAt, { kills: myKill({ throughSmoke: true }) })), [0, 0]);
});


test("TS-197: enemy-in-sight accuracy", () => {
  const mkMatch = (geometryId: string | null) =>
    aimMatch({
      geometryId,
      sightings: [
        sighting({ player: ME, enemy: E1, start: sec(1), end: sec(2) }),
        sighting({ player: ME, enemy: E2, start: sec(10), end: sec(10) }),
        sighting({ player: MATE, enemy: E1, start: sec(20), end: sec(21) }),
      ],
      shots: [
        shot({ tick: sec(0.5), shooter: ME }),
        shot({ tick: sec(1) + 32, shooter: ME }),
        shot({ tick: sec(2) + 64, shooter: ME }),
        shot({ tick: sec(2) + 66, shooter: ME }),
        shot({ tick: sec(10) + 30, shooter: ME }),
        shot({ tick: sec(20) + 10, shooter: ME }),
      ],
      hurts: [
        hurt({ tick: sec(0.5), attacker: ME, victim: E1 }),
        hurt({ tick: sec(1) + 32, attacker: ME, victim: E1 }),
        hurt({ tick: sec(10) + 30, attacker: ME, victim: E2 }),
      ],
    });
  const pass = shotPass(mkMatch("g-test"), ME);
  assert.deepEqual(pass.samples.shots.map((x) => x.hit), [true, false, true]);
  assert.deepEqual(summarizeAim([pass.samples]).overall.accuracy, { hits: 2, shots: 3, pct: 67 });
  // The out-of-sight hurt at sec(0.5) is still linked to its shot.
  assert.equal(pass.shotHurts.get(0)?.length, 1);
  const off = summarizeAim([collectAimSamples(mkMatch(null), ME)]).overall.accuracy;
  assert.deepEqual(off, { hits: 0, shots: 0, pct: null });
});

test("TS-198: spray", () => {
  const run = (weapon: string, start: number, gaps: number[]) => {
    let t = start;
    return [start, ...gaps.map((g) => (t += g))].map((tick) => shot({ tick, shooter: ME, weapon }));
  };
  const shots = [
    ...run("ak47", sec(2), [6, 6]),
    ...run("ak47", sec(5), [6]),
    ...run("ak47", sec(8), [6, 16, 6]),
    ...run("ak47", sec(11), [12, 12]),
    ...run("ak47", sec(14), [13, 13]),
    ...run("glock", sec(17), [6, 6]),
    ...run("mp9", sec(20), [6, 6]),
    shot({ tick: sec(23), shooter: ME, weapon: "ak47" }),
    shot({ tick: sec(23) + 6, shooter: ME, weapon: "ak47" }),
    shot({ tick: sec(23) + 12, shooter: ME, weapon: "m4a1_silencer" }),
  ];
  const mkMatch = (start: number) =>
    aimMatch({
      sightings: [sighting({ player: ME, enemy: E1, start, end: sec(30) })],
      shots,
      hurts: [
        hurt({ tick: sec(2), attacker: ME, victim: E1 }),
        hurt({ tick: sec(2) + 6, attacker: ME, victim: E1 }),
      ],
    });
  const s = collectAimSamples(mkMatch(sec(0)), ME);
  assert.deepEqual(s.spray.map((x) => x.hit), [true, true, false, false, false, false]);
  assert.ok(s.spray.every((x) => x.cls === "rifle"));
  // Intended: with the window starting after the sec(2) spray, only the sec(11) spray remains.
  assert.equal(collectAimSamples(mkMatch(sec(3)), ME).spray.length, 3);
});

test("TS-199: headshot accuracy H", () => {
  const defs: [string, string[]][] = [
    ["ak47", ["head"]],
    ["ak47", ["chest"]],
    ["ak47", []],
    ["ak47", ["neck"]],
    ["awp", ["head"]],
    ["ssg08", ["head"]],
    ["nova", ["chest", "head", "left_leg"]],
  ];
  const shots = defs.map(([weapon], i) => shot({ tick: sec(1 + i), shooter: ME, weapon }));
  const hurts = defs.flatMap(([weapon, groups], i) =>
    groups.map((hitgroup) =>
      hurt({ tick: sec(1 + i), attacker: ME, victim: E1, weapon, hitgroup: hitgroup as never }),
    ),
  );
  shots.push(shot({ tick: sec(50), shooter: ME }));
  hurts.push(hurt({ tick: sec(50), attacker: ME, victim: E1, hitgroup: "head" }));
  for (const geometryId of ["g-test", null]) {
    const m = aimMatch({
      geometryId,
      sightings: [sighting({ player: ME, enemy: E1, start: sec(0), end: sec(10) })],
      shots,
      hurts,
    });
    const h = collectAimSamples(m, ME).hits;
    assert.equal(h.length, 6);
    assert.equal(h.filter((x) => x.head).length, 4);
    assert.deepEqual(h.filter((x) => x.cls === "sniper"), [{ head: true, cls: "sniper" }]);
  }
});

test("TS-200: counter-strafing", () => {
  const m = aimMatch({
    sightings: [sighting({ player: ME, enemy: E1, start: sec(0), end: sec(30) })],
    shots: [
      shot({ tick: sec(1), shooter: ME, speed: 20 }),
      shot({ tick: sec(2), shooter: ME, speed: 100 }),
      shot({ tick: sec(3), shooter: ME, speed: 10, ducked: true }),
      shot({ tick: sec(4), shooter: ME, speed: 10, weapon: "glock" }),
      shot({ tick: sec(5), shooter: ME, speed: 5000 }),
      shot({ tick: sec(6), shooter: ME, speed: 0 }),
      shot({ tick: sec(6) + 6, shooter: ME, speed: 0 }),
      shot({ tick: sec(6) + 12, shooter: ME, speed: 0 }),
      shot({ tick: sec(60), shooter: ME, speed: 10 }),
    ],
  });
  const s = collectAimSamples(m, ME);
  assert.deepEqual(s.counted.map((x) => x.strafed), [true, false, true, true, true]);
  assert.deepEqual(summarizeAim([s]).overall.counterStrafe, { n: 5, pct: 80, medianSpeed: 0 });
});
