import { AnalyzedDeath, MatchData, Side } from '../types';
import { ALL_TAGS, DEATH_TAGS, THRESHOLDS } from '../analysis/death-tags';
import { BUY } from '../analysis/game-rules';
import { playerStats } from '../analysis/aggregate';
import { collectAimSamples, summarizeAim } from '../analysis/aim';
import { playerReport } from '../analysis/player-report';

const mmss = (sec: number) => {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function buyLabel(avg: number): string {
  if (avg < BUY.forceBuyMin) return 'eco';
  if (avg < BUY.coachTeamFullBuyMin) return 'force/half';
  return 'full';
}

/**
 * A compact, factual text description of the match from one player's point of view.
 * Everything the coach is allowed to talk about must be in here.
 */
export function buildDigest(m: MatchData, steamId: string): string {
  const me = m.players.find((p) => p.steamId === steamId);
  if (!me) throw new Error('Player not in this match');
  const name = (s: string | null) => (s ? m.players.find((p) => p.steamId === s)?.name ?? '?' : 'world');
  const stats = playerStats(m);
  const { deaths, summary, aim } = playerReport(m, steamId);
  const deathByRound = new Map<number, AnalyzedDeath>(deaths.map((d) => [d.round, d]));
  const last = m.rounds[m.rounds.length - 1];
  const myScore = me.team === 'A' ? last.scoreA : last.scoreB;
  const theirScore = me.team === 'A' ? last.scoreB : last.scoreA;
  const tr = m.tickRate;

  const lines: string[] = [];
  lines.push(`# Match: ${m.map}`);
  lines.push(`Player being coached: ${me.name}. Final score (their team first): ${myScore}-${theirScore} (${myScore > theirScore ? 'WIN' : myScore < theirScore ? 'LOSS' : 'DRAW'}). ${m.rounds.length} rounds. Round timer is 1:55 after freeze time; times below are seconds since freeze time ended.`);
  lines.push('');
  lines.push('## Scoreboard');
  lines.push('| Player | Team | K | D | A | ADR | HS% | Opening K/D | Deaths traded % | Teammate deaths traded | Clutches won | Utility thrown |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const s of [...stats].sort((a, b) => (a.team === me.team ? -1 : 1) - (b.team === me.team ? -1 : 1) || b.kills - a.kills)) {
    lines.push(`| ${s.name}${s.steamId === steamId ? ' (YOU)' : ''} | ${s.team === me.team ? 'mine' : 'enemy'} | ${s.kills} | ${s.deaths} | ${s.assists} | ${s.adr} | ${s.hsPct} | ${s.openingKills}/${s.openingDeaths} | ${s.tradedDeathPct} | ${s.trades.traded}/${s.trades.chances} | ${s.clutches.filter((c) => c.won).length}/${s.clutches.length} | ${s.utilityThrown} |`);
  }
  lines.push('');
  if (aim) {
    const own = aim.overall;
    const all = summarizeAim(m.players.map((p) => collectAimSamples(m, p.steamId))).overall;
    const val = (v: number | null, fmt: (n: number) => string) => (v == null ? 'n/a' : fmt(v));
    const deg = (n: number) => `${n.toFixed(1)}°`;
    const ms = (n: number) => `${Math.round(n)} ms`;
    const pct = (n: number) => `${Math.round(n)}%`;
    const pair = (a: number | null, b: number | null, fmt: (n: number) => string, bracketFmt = fmt) =>
      `${val(a, fmt)} (${val(b, bracketFmt)})`;
    const plain = (n: number) => String(Math.round(n));
    lines.push(
      `Aim (approximate; match value in brackets): crosshair placement ${pair(own.placement.deg, all.placement.deg, deg)}, time to damage ${pair(own.ttd.ms, all.ttd.ms, ms, plain)}, accuracy while an enemy was in sight ${pair(own.accuracy.pct, all.accuracy.pct, pct)}, spray accuracy ${pair(own.sprayAccuracy.pct, all.sprayAccuracy.pct, pct)}, headshot accuracy ${pair(own.headAccuracy.pct, all.headAccuracy.pct, pct)}, counter-strafed shots ${pair(own.counterStrafe.pct, all.counterStrafe.pct, pct)}.`,
    );
    lines.push('');
  }
  lines.push(`## Death patterns of ${me.name} (automatic tags, heuristic)`);
  lines.push(`Total deaths: ${summary.totalDeaths}. By side: T ${summary.bySide.T}, CT ${summary.bySide.CT}.`);
  lines.push(
    Object.entries(summary.tagCounts)
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([t, n]) => `${DEATH_TAGS[t as keyof typeof DEATH_TAGS].label}: ${n}`)
      .join('; ') || 'none',
  );
  lines.push(`Deadliest places: ${summary.byPlace.slice(0, 6).map((p) => `${p.place} (${p.deaths})`).join(', ') || 'n/a'}.`);
  lines.push(`Deaths by time into round: ${summary.byTime.map((b) => `${b.bucket}: ${b.deaths}`).join(', ')}.`);
  lines.push('');
  const { trades, clutches } = stats.find((s) => s.steamId === steamId)!;
  lines.push(`## Team play of ${me.name}`);
  lines.push(
    `Trade chances (a teammate killed by an enemy while I was alive): ${trades.chances}. I traded ${trades.traded}, another teammate traded ${trades.tradedByMates}. I was close (within ${THRESHOLDS.isolatedDist} units) for ${trades.closeChances} of them: I traded ${trades.closeTraded}, nobody traded ${trades.closeUntraded}. A trade is a kill on the killer within ${THRESHOLDS.tradeWindowSec}s.`,
  );
  lines.push(
    `Clutches (rounds where I was the last one alive on my team): ${
      clutches.map((c) => `R${c.round} 1v${c.versus} as ${c.side}, ${c.kills} ${c.kills === 1 ? 'kill' : 'kills'}, ${c.won ? 'WON' : 'LOST'}`).join('; ') || 'none'
    }.`,
  );
  lines.push('');
  lines.push(`Tag definitions: ${ALL_TAGS.map((t) => `${t} = ${DEATH_TAGS[t].definition}`).join('; ')}.`);
  lines.push('');
  lines.push('## Round by round');

  for (const r of m.rounds) {
    const mySide: Side | undefined = r.players.find((p) => p.steamId === steamId)?.side;
    const won = r.winnerTeam === me.team;
    const teamEquip = (side: Side | undefined) => {
      const ps = r.players.filter((p) => p.side === side);
      return ps.length ? Math.round(ps.reduce((a, p) => a + p.equipValue, 0) / ps.length) : 0;
    };
    const enemySide: Side | undefined = mySide === 'CT' ? 'T' : mySide === 'T' ? 'CT' : undefined;
    const myEq = teamEquip(mySide);
    const enEq = teamEquip(enemySide);
    const myRow = r.players.find((p) => p.steamId === steamId);
    const scoreMine = me.team === 'A' ? r.scoreA : r.scoreB;
    const scoreTheirs = me.team === 'A' ? r.scoreB : r.scoreA;
    const plant = r.bombPlantTick ? `bomb planted ${r.bombSite ?? ''} at ${mmss((r.bombPlantTick - r.startTick) / tr)}` : 'no plant';
    lines.push(
      `### R${r.number} — ${mySide ?? '?'} — ${won ? 'WON' : 'LOST'} (${r.reason}), score after ${scoreMine}-${scoreTheirs}. Buy: team avg $${myEq} (${buyLabel(myEq)}) vs enemy $${enEq} (${buyLabel(enEq)}); my equip $${myRow?.equipValue ?? '?'}. ${plant}.`,
    );
    const roundKills = m.kills.filter((k) => k.round === r.number).sort((a, b) => a.tick - b.tick);
    const feed = roundKills.map((k) => {
      const t = mmss((k.tick - r.startTick) / tr);
      const mineKiller = m.players.find((p) => p.steamId === k.attacker)?.team === me.team;
      const who = (s: string | null) => (s === steamId ? 'YOU' : name(s));
      return `${t} ${who(k.attacker)}${k.attacker ? (mineKiller ? '(mine)' : '(enemy)') : ''} killed ${who(k.victim)} [${k.weapon}${k.headshot ? ', HS' : ''}${k.wallbang ? ', wallbang' : ''}${k.throughSmoke ? ', through smoke' : ''}] at ${k.victimPlace || '?'}`;
    });
    if (feed.length) lines.push(`Kill feed: ${feed.join(' | ')}`);
    const util = m.utility.filter((u) => u.round === r.number && u.thrower === steamId);
    if (util.length) lines.push(`My utility: ${util.map((u) => `${u.type} at ${mmss((u.tick - r.startTick) / tr)}`).join(', ')}`);
    const d = deathByRound.get(r.number);
    if (d) {
      lines.push(
        `MY DEATH: ${mmss(d.timeIntoRound)} at ${d.place || '?'} by ${d.killerName} (${d.killerWeapon}) while holding ${d.myWeapon || '?'}; tags: ${d.tags.join(', ') || 'none'}; ${d.teammatesAlive} teammates vs ${d.enemiesAlive} enemies alive; nearest teammate ${d.nearestTeammateDist == null ? 'n/a (none alive)' : `${d.nearestTeammateDist}u`}; damaged by: ${d.attackersLast3s.join(', ') || '-'}; ${d.tradedBy ? `traded by ${d.tradedBy}` : 'not traded'}.`,
      );
    } else lines.push('I survived this round.');
  }
  return lines.join('\n');
}
