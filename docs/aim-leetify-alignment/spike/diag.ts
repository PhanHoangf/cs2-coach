import * as fs from 'fs';
import { parseTicks } from '@laihoe/demoparser2';
import { parseDemo, sid, visTicks, visibleSamples, buildSightingSpans, VisCols } from '../../../backend/src/parser/parse-demo';
import { VIS_STEP } from '../../../backend/src/parser/constants';
import { shotPass, engagements } from '../../../backend/src/analysis/aim';
const file = process.argv[2];
const buf = fs.readFileSync(file);
const m = parseDemo(buf, 'x');
const visRound = new Map<number, number>();
m.rounds.forEach((r, i) => { for (const t of visTicks([r], VIS_STEP)) visRound.set(t, i + 1); });
const cols = parseTicks(buf, ['approximate_spotted_by', 'team_num', 'is_alive'], [...visRound.keys()], undefined, true) as VisCols;
const by = new Map<number, any[]>();
for (const s of visibleSamples(cols)) { const r = visRound.get(s.tick); if (r) (by.get(r) ?? by.set(r, []).get(r)!).push(s); }
const spans = [...by].flatMap(([r, s]) => buildSightingSpans(s, r, 16));
const cat: Record<string, number> = {};
const deltas: number[] = [];
for (const p of m.players) {
  const pass = shotPass(m, p.steamId);
  for (const e of engagements(m, p.steamId, pass)) {
    const k = e.kill;
    if (!e.firstHurt || !k || k.attacker !== p.steamId || k.wallbang || k.throughSmoke) continue;
    if (!k.attackerSide || k.attackerSide === k.victimSide) continue;
    const h = e.firstHurt.tick;
    const mine = spans.filter((s) => s.round === e.round && s.player === p.steamId && s.enemy === e.enemy);
    let c: string;
    if (!mine.length) c = 'no span for pair';
    else if (mine.some((s) => s.start < h && s.end + 192 >= h)) c = 'ok';
    else if (mine.some((s) => s.start >= h && s.start - h <= 32)) c = 'late<=0.5s (start>=hurt)';
    else if (mine.some((s) => s.start > h)) { c = 'late>0.5s'; deltas.push(Math.min(...mine.filter((s) => s.start > h).map((s) => s.start - h)) / 64); }
    else c = 'spans all end >3s before hurt';
    cat[c] = (cat[c] ?? 0) + 1;
  }
}
console.log(file, cat, 'late>0.5 deltas s', deltas.map((d) => d.toFixed(1)).join(' '));
