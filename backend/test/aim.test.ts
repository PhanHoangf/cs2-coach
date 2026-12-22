import { test } from "node:test";
import assert from "node:assert/strict";
import {
  WEAPON_CLASS,
  MAX_SPEED,
  weaponClass,
  fireNamesFor,
  viewAngleDeg,
  collectAimSamples,
  matchAim,
  summarizeAim,
  type AimSamples,
} from "../src/analysis/aim";
import { aimMatch, hurt, kill, shot, sighting, sec, ME, MATE, E1, E2 } from "./helpers/match-builders";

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

test("TS-114: accuracy and hits", () => {
  const w = (weapon: string, ticks: number[]) => ticks.map((t) => shot({ tick: t, shooter: ME, weapon }));
  const m = aimMatch({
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
});

test("TS-115: counter-strafing", () => {
  const m = aimMatch({
    shots: [
      shot({ tick: sec(1), shooter: ME, speed: 20 }),
      shot({ tick: sec(2), shooter: ME, speed: 200 }),
      shot({ tick: sec(2) + 10, shooter: ME, speed: 10 }),
      shot({ tick: sec(5), shooter: ME, speed: 50 }),
    ],
  });
  const c = collectAimSamples(m, ME).counted;
  assert.deepEqual(c.map((x) => x.strafed), [true, false, true]);
  assert.deepEqual(summarizeAim([collectAimSamples(m, ME)]).overall.counterStrafe, {
    n: 3,
    pct: 67,
    medianSpeed: 50,
  });
});

test("TS-115b: implausible speeds (position jumps) are not counted", () => {
  const m = aimMatch({
    shots: [
      shot({ tick: sec(1), shooter: ME, speed: 20 }),
      shot({ tick: sec(3), shooter: ME, speed: 5000 }),
      shot({ tick: sec(5), shooter: ME, speed: 200 }),
    ],
  });
  assert.deepEqual(collectAimSamples(m, ME).counted.map((x) => x.speed), [20, 200]);
});

test("TS-116b: a kill without a matched first hit adds no TTK sample", () => {
  const m = aimMatch({ kills: [mk(sec(1), E1)] });
  assert.deepEqual(collectAimSamples(m, ME).ttk, []);
});

test("TS-124: pooling uses raw samples", () => {
  const mk = (ttk: number[], hits: number, shots: number): AimSamples => ({
    placement: [],
    firstHit: [],
    ttk: ttk.map((ms) => ({ ms, cls: "rifle" as const })),
    shots: Array.from({ length: shots }, (_, i) => ({ hit: i < hits, cls: "rifle" as const })),
    counted: [],
  });
  const s = summarizeAim([mk([100, 100, 100], 1, 10), mk([500, 500, 500, 500, 500], 30, 100)]);
  assert.equal(s.overall.ttk.ms, 500);
  assert.deepEqual(s.overall.accuracy, { hits: 31, shots: 110, pct: 28 });
  const e = summarizeAim([]);
  assert.deepEqual(e, {
    overall: {
      placement: { deg: null, n: 0 },
      firstHit: { ms: null, n: 0 },
      ttk: { ms: null, n: 0 },
      accuracy: { pct: null, hits: 0, shots: 0 },
      counterStrafe: { pct: null, medianSpeed: null, n: 0 },
    },
    byClass: {},
  });
});

const mk = (tick: number, victim: string, extra: object = {}, round = 1) =>
  kill({ tick, victim, attacker: ME, round, attackerSide: "T", victimSide: "CT", ...extra });
const firstShots = (m: ReturnType<typeof aimMatch>) =>
  collectAimSamples(m, ME).firstHit.map((x) => x.ms).sort((a, b) => a - b);

test("TS-116: TTK one-tap and multi-hit", () => {
  const m = aimMatch(
    {
      hurts: [
        hurt({ tick: sec(1), attacker: ME, victim: E1 }),
        hurt({ tick: sec(10), attacker: ME, victim: E2 }),
        hurt({ tick: sec(10) + 16, attacker: ME, victim: E2 }),
        hurt({ tick: sec(1), attacker: ME, victim: E1, round: 2 }),
      ],
      kills: [mk(sec(1), E1), mk(sec(10) + 32, E2), mk(sec(1) + 64, E1, {}, 2)],
    },
    2,
  );
  const s = collectAimSamples(m, ME);
  assert.deepEqual(s.ttk.map((x) => x.ms).sort((a, b) => a - b), [0, 500, 1000]);
  assert.deepEqual(summarizeAim([s]).overall.ttk, { ms: 500, n: 3 });
  assert.ok(s.ttk.every((x) => x.cls === "rifle"));
});

test("TS-120: non-weapon and team damage ignored", () => {
  const m = aimMatch({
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
  assert.deepEqual(s.ttk.map((x) => x.ms), [0]);
  assert.deepEqual(s.firstHit.map((x) => x.ms), [0]);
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
  const ttk = collectAimSamples(m, ME).ttk.map((x) => x.ms).sort((a, b) => a - b);
  assert.deepEqual(ttk, [250, 500, 500, 500]);
});

test("TS-123: minimum samples and class filtering", () => {
  const events = (weapon: string, from: number) =>
    [0, 1, 2, 3, 4].slice(0, weapon === "ak47" ? 2 : 3).map((i) => sec(from + i * 10));
  const ticks = [
    ...events("ak47", 1).map((t) => ["ak47", t] as const),
    ...events("glock", 100).map((t) => ["glock", t] as const),
  ];
  const m = aimMatch({
    shots: ticks.map(([weapon, t]) => shot({ tick: t, shooter: ME, weapon })),
    hurts: ticks.map(([weapon, t]) => hurt({ tick: t, attacker: ME, victim: E1, weapon })),
    kills: ticks.map(([weapon, t]) => mk(t, E1, { weapon })),
  });
  const s = summarizeAim([collectAimSamples(m, ME)]);
  assert.deepEqual(s.overall.ttk, { ms: 0, n: 5 });
  assert.deepEqual(s.overall.firstHit, { ms: 0, n: 5 });
  assert.deepEqual(s.byClass.rifle?.ttk, { ms: null, n: 2 });
  assert.deepEqual(s.byClass.pistol?.ttk, { ms: 0, n: 3 });
  assert.equal(s.byClass.sniper, undefined);
  assert.deepEqual(s.overall.placement, { deg: null, n: 0 });
});

test("TS-125: matchAim shape and states", () => {
  const shots = (id: string) => [10, 20, 30].map((t) => shot({ tick: sec(t), shooter: id }));
  const m = aimMatch({
    shots: [ME, MATE, E1, E2].flatMap(shots),
    hurts: [10, 20, 30].map((t) => hurt({ tick: sec(t), attacker: ME, victim: E1 })),
  });
  const r = matchAim(m, ME);
  assert.equal(r.status, "ready");
  assert.equal(r.players.length, 4);
  assert.equal(r.players.find((p) => p.steamId === ME)?.aim.accuracy.pct, 100);
  assert.deepEqual(r.match?.accuracy, { hits: 3, shots: 12, pct: 25 });
  assert.equal(r.viewed?.overall.accuracy.pct, 100);
  assert.deepEqual(Object.keys(r.viewed!.overall), [
    "placement",
    "firstHit",
    "ttk",
    "accuracy",
    "counterStrafe",
  ]);
  const n = matchAim(m, "nobody");
  assert.equal(n.viewed, null);
  assert.equal(n.players.length, 4);
  assert.deepEqual(n.match, r.match);
  const re = { steamId: ME, status: "reanalysing", viewed: null, players: [], match: null };
  assert.deepEqual(matchAim({ ...m, version: 2 }, ME), re);
  assert.deepEqual(matchAim({ ...m, shots: undefined } as never, ME), re);
});

test("TS-142: time to first hit", () => {
  const sh = (tick: number, weapon = "ak47") => shot({ tick, shooter: ME, weapon });
  const m = aimMatch({
    shots: [
      sh(sec(1)),
      sh(sec(10)), sh(sec(10) + 16), sh(sec(10) + 32),
      sh(sec(20)), sh(sec(20) + 40), sh(sec(20) + 56),
      sh(sec(30), "glock"), sh(sec(30) + 16), sh(sec(30) + 32),
      sh(sec(40)), sh(sec(40) + 16),
      sh(sec(50)), sh(sec(50) + 16),
      sh(sec(60)),
    ],
    hurts: [
      hurt({ tick: sec(1), attacker: ME, victim: E1 }),
      hurt({ tick: sec(10) + 32, attacker: ME, victim: E1 }),
      hurt({ tick: sec(20) + 56, attacker: ME, victim: E1 }),
      hurt({ tick: sec(30) + 32, attacker: ME, victim: E1 }),
      hurt({ tick: sec(40) + 20, attacker: E1, victim: ME }),
      hurt({ tick: sec(50) + 16, attacker: ME, victim: E2 }),
      hurt({ tick: sec(60), attacker: ME, victim: E1 }),
    ],
    kills: [mk(sec(50) + 16, E2, { wallbang: true })],
    sightings: [{ round: 1, player: ME, enemy: E1, start: sec(55), end: sec(59), pitch: 0, yaw: 0, weapon: "ak47" }],
  });
  assert.deepEqual(firstShots(m), [0, 0, 250, 250, 250, 500]);
  assert.deepEqual(summarizeAim([collectAimSamples(m, ME)]).overall.firstHit, { ms: 250, n: 6 });
  assert.ok(collectAimSamples(m, ME).firstHit.every((x) => x.cls === "rifle"));
});

const placement = (m: ReturnType<typeof aimMatch>) =>
  collectAimSamples(m, ME).placement.map((x) => x.deg);
const hit = (tick: number, yaw = 10, victim = E1, round = 1) => ({
  shot: shot({ tick, shooter: ME, yaw, round }),
  hurt: hurt({ tick, attacker: ME, victim, round }),
});

test("TS-117: placement from a running span, and re-engagement inside one span", () => {
  const a = aimMatch({
    sightings: [sighting({ start: sec(1), end: sec(1) + 30, player: ME, enemy: E1 })],
    shots: [shot({ tick: sec(1) + 32, shooter: ME, yaw: 10 })],
    hurts: [hurt({ tick: sec(1) + 32, attacker: ME, victim: E1 })],
    kills: [mk(sec(1) + 40, E1)],
  });
  const s = collectAimSamples(a, ME);
  assert.equal(s.placement.length, 1);
  assert.ok(Math.abs(s.placement[0].deg - 10) < 0.01);
  assert.equal(s.placement[0].cls, "rifle");
  assert.deepEqual(s.firstHit.map((x) => x.ms), [0]);
  assert.deepEqual(s.ttk.map((x) => x.ms), [125]);

  const h1 = hit(sec(71), 5, E2);
  const h2 = hit(sec(76), 20, E2);
  const b = aimMatch({
    sightings: [sighting({ start: sec(70), end: sec(80), player: ME, enemy: E2, yaw: 0 })],
    shots: [h1.shot, h2.shot],
    hurts: [h1.hurt, h2.hurt],
  });
  const deg = placement(b);
  assert.equal(deg.length, 2);
  assert.ok(Math.abs(deg[0] - 5) < 0.01 && Math.abs(deg[1] - 20) < 0.01);
});

test("TS-118: placement skipped without a running span", () => {
  const hs = [sec(1), sec(10), sec(20), sec(30)].map((t) => hit(t));
  const m = aimMatch({
    shots: hs.map((h) => h.shot),
    hurts: hs.map((h) => h.hurt),
    sightings: [
      sighting({ start: sec(10), end: sec(10) + 20, player: ME, enemy: E1 }),
      sighting({ start: sec(14), end: sec(16), player: ME, enemy: E1 }),
      sighting({ start: sec(25), end: sec(27), player: ME, enemy: E1 }),
    ],
  });
  const s = collectAimSamples(m, ME);
  assert.equal(s.placement.length, 1);
  assert.ok(Math.abs(s.placement[0].deg - 10) < 0.01);
  assert.deepEqual(s.firstHit.map((x) => x.ms), [0, 0, 0, 0]);
});

test("TS-119: wallbang and through-smoke kills", () => {
  const a1 = shot({ tick: sec(1), shooter: ME, yaw: 5 });
  const a2 = shot({ tick: sec(1) + 16, shooter: ME, yaw: 5 });
  const b1 = shot({ tick: sec(10), shooter: ME, yaw: 5 });
  const b2 = shot({ tick: sec(10) + 16, shooter: ME, yaw: 5 });
  const r2 = 100000; // round 2 sits later on the timeline, so its shot does not interleave with round 1
  const c = hit(sec(1) + r2, 5, E1, 2);
  const m = aimMatch(
    {
      sightings: [
        sighting({ start: sec(1) - 64, end: sec(1) - 10, player: ME, enemy: E1 }),
        sighting({ start: sec(10) - 64, end: sec(10) - 10, player: ME, enemy: E2 }),
        sighting({ start: sec(1) + r2 - 64, end: sec(1) + r2 - 10, player: ME, enemy: E1, round: 2 }),
      ],
      shots: [a1, a2, b1, b2, c.shot],
      hurts: [
        hurt({ tick: sec(1) + 16, attacker: ME, victim: E1 }),
        hurt({ tick: sec(10) + 16, attacker: ME, victim: E2 }),
        c.hurt,
      ],
      kills: [mk(sec(1) + 32, E1, { wallbang: true }), mk(sec(10) + 32, E2, { throughSmoke: true })],
    },
    2,
  );
  const s = collectAimSamples(m, ME);
  assert.equal(s.placement.length, 1);
  assert.ok(Math.abs(s.placement[0].deg - 5) < 0.01);
  assert.deepEqual(s.firstHit.map((x) => x.ms).sort((x, y) => x - y), [0, 250, 250]);
  assert.deepEqual(s.ttk.map((x) => x.ms), [250, 250]);
});

test("TS-121: placement skipped for non-firearms and blind", () => {
  const ticks = [10, 20, 30, 40, 50].map(sec);
  const hs = ticks.map((t) => hit(t));
  const weapons = ["knife", "hegrenade", "ak47", "ak47", "ak47"];
  const m = aimMatch({
    shots: hs.map((h) => h.shot),
    hurts: hs.map((h) => h.hurt),
    sightings: ticks.map((t, i) =>
      sighting({ start: t - 64, end: t - 2, player: ME, enemy: E1, weapon: weapons[i] }),
    ),
    blinds: [
      { tick: ticks[2] - 64 - 10, round: 1, attacker: E1, victim: ME, duration: 1 },
      { tick: ticks[3] - 64 - 64, round: 1, attacker: E1, victim: ME, duration: 0.5 },
      { tick: ticks[4] - 5, round: 1, attacker: E1, victim: ME, duration: 2 },
    ],
  });
  const s = collectAimSamples(m, ME);
  assert.equal(s.placement.length, 2);
  assert.equal(s.firstHit.length, 5);
});

test("TS-121b: display-name weapons on sightings are classified", () => {
  const ticks = [10, 20, 30].map(sec);
  const hs = ticks.map((t) => hit(t));
  const m = aimMatch({
    shots: hs.map((h) => h.shot),
    hurts: hs.map((h) => h.hurt),
    sightings: ticks.map((t, i) =>
      sighting({ start: t - 64, end: t - 2, player: ME, enemy: E1, weapon: ["AK-47", "USP-S", "knife_t"][i] }),
    ),
  });
  assert.equal(placement(m).length, 2);
});

test("TS-143: placement median, minimum samples and rounding", () => {
  const yaws: [number, string, string][] = [
    [2, "ak47", "ak47"], [4, "ak47", "ak47"], [6.24, "ak47", "ak47"], [8, "ak47", "ak47"], [30, "ak47", "ak47"],
    [1, "usp_silencer", "hkp2000"], [3, "usp_silencer", "hkp2000"],
  ];
  const shots = [], hurts = [], sightings = [];
  yaws.forEach(([yaw, fire, hurtName], i) => {
    const t = sec(10 + i * 10);
    shots.push(shot({ tick: t, shooter: ME, weapon: fire, yaw }));
    hurts.push(hurt({ tick: t, attacker: ME, victim: E1, weapon: hurtName }));
    sightings.push(sighting({ start: t - 64, end: t - 2, player: ME, enemy: E1, weapon: fire, yaw: 0 }));
  });
  const sum = summarizeAim([collectAimSamples(aimMatch({ shots, hurts, sightings }), ME)]);
  assert.deepEqual(sum.overall.placement, { deg: 4, n: 7 });
  assert.deepEqual(sum.byClass.rifle?.placement, { deg: 6.2, n: 5 });
  assert.deepEqual(sum.byClass.pistol?.placement, { deg: null, n: 2 });
});
