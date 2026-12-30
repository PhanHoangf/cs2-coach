import { MatchOverview, PlayerInfo, Pos, ReplayResponse, UtilityType } from '../../../core/types';
import { isNamedPlace } from '../../../shared/verdict';
import { ViewedPlayer } from '../../../shared/viewed-player';

/** Where a player is at one moment, and how they relate to the viewed player. */
export interface ReplayMarker extends Pos {
  steamId: string;
  /** "You" or the player's name. */
  name: string;
  who: 'viewed' | 'team' | 'enemy';
  /** A dead player stays where they died. */
  alive: boolean;
  /** Degrees, 0 = +x, counterclockwise. */
  yaw: number;
}

export interface ReplayGrenade extends Pos {
  type: UtilityType;
  /** World units. */
  radius: number;
}

/** What the map shows at one moment. */
export interface ReplayFrame {
  /** The dead first and the viewed player last, so drawing in order keeps the important ones on top. */
  players: ReplayMarker[];
  grenades: ReplayGrenade[];
}

export interface ReplayEvent {
  sec: number;
  text: string;
}

/**
 * For how long and how large a landed grenade is drawn. These are drawing constants, about what the
 * game does: the demo says only where and when it went off.
 */
const GRENADE_DRAWING: Record<UtilityType, { sec: number; radius: number }> = {
  smoke: { sec: 20, radius: 144 },
  molotov: { sec: 7, radius: 130 },
  flash: { sec: 0.6, radius: 80 },
  he: { sec: 0.6, radius: 160 },
  decoy: { sec: 0.6, radius: 50 },
};

type Moves = Pick<ReplayResponse, 'stepSec' | 'tracks' | 'detonations'>;

/**
 * One round of a match as something to play back: how long it lasts, what happened in it, and the
 * frame at any moment. Times are seconds after freeze end. The moves are loaded per round, so the
 * frame takes them apart from the match. Null when the match has no such round.
 */
export function roundReplay(match: MatchOverview, number: number, viewed: ViewedPlayer) {
  const round = match.rounds.find((r) => r.number === number);
  if (!round) return null;
  const secAt = (tick: number) => (tick - round.startTick) / match.tickRate;
  const seconds = secAt(round.endTick);
  /** The replay stops at the end of the round, so a later kill, such as by the bomb, shows there. */
  const happenedAt = (tick: number) => Math.min(secAt(tick), seconds);
  // What still happens after a round can be counted to the next one, before it starts.
  const started = ({ tick }: { tick: number }) => tick >= round.startTick;
  const kills = match.kills.filter((k) => k.round === number && started(k));
  const diedAt = new Map(kills.map((k) => [k.victim, happenedAt(k.tick)]));
  const playerOf = new Map(match.players.map((p) => [p.steamId, p]));

  const isYou = (id: string) => viewed.isYou && id === viewed.steamId;
  const nameOf = (id: string) => (isYou(id) ? 'You' : (playerOf.get(id)?.name ?? '?'));
  const whoIs = (p: PlayerInfo) =>
    p.steamId === viewed.steamId ? 'viewed' : p.team === viewed.team ? 'team' : 'enemy';

  function killText({ attacker, victim, victimPlace, weapon }: (typeof kills)[number]) {
    const how = `${isNamedPlace(victimPlace) ? ` at ${victimPlace}` : ''} (${weapon})`;
    if (!attacker) return `${nameOf(victim)} ${isYou(victim) ? 'die' : 'dies'}${how}`;
    const whom = isYou(victim) ? 'you' : nameOf(victim);
    return `${nameOf(attacker)} ${isYou(attacker) ? 'kill' : 'kills'} ${whom}${how}`;
  }

  const events = (): ReplayEvent[] => {
    const winner = round.winnerTeam;
    const outcome = !winner
      ? ''
      : winner === viewed.team
        ? `, ${viewed.possessive} team wins`
        : ', the enemy wins';
    const plant = round.bombPlantTick;
    const site = round.bombSite;
    return [
      { tick: round.startTick, text: 'Round starts' },
      ...(plant === null
        ? []
        : [{ tick: plant, text: `The bomb is planted${site ? ` at ${site}` : ''}` }]),
      ...kills.map((k) => ({ tick: k.tick, text: killText(k) })),
      { tick: round.endTick, text: `Round ends${outcome}` },
    ]
      .sort((a, b) => a.tick - b.tick)
      .map(({ tick, text }) => ({ sec: happenedAt(tick), text }));
  };

  /** Null for a player who hasn't been seen yet. */
  function markerAt(player: PlayerInfo, { tracks, stepSec }: Moves, sec: number) {
    const sample = sec / stepSec;
    const track = tracks.filter((t) => t.player === player.steamId && t.start <= sample).at(-1);
    if (!track) return null;
    const last = track.x.length - 1;
    const at = Math.min(sample - track.start, last);
    const i = Math.floor(at);
    const next = Math.min(i + 1, last);
    const between = (values: number[]) => values[i] + (values[next] - values[i]) * (at - i);
    return {
      steamId: player.steamId,
      name: nameOf(player.steamId),
      who: whoIs(player),
      // The kill has the exact moment. The samples also end for a player who left the game.
      alive: sec < (diedAt.get(player.steamId) ?? Infinity) && sample - track.start < last + 1,
      x: between(track.x),
      y: between(track.y),
      z: between(track.z),
      yaw: track.yaw[i] + turn(track.yaw[i], track.yaw[next]) * (at - i),
    } satisfies ReplayMarker;
  }

  function frame(moves: Moves, sec: number): ReplayFrame {
    const players = match.players.flatMap((p) => markerAt(p, moves, sec) ?? []);
    const layer = (m: ReplayMarker) => (m.who === 'viewed' ? 2 : m.alive ? 1 : 0);
    const grenades = moves.detonations.filter(started).flatMap(({ tick, type, x, y, z }) => {
      const { sec: lasts, radius } = GRENADE_DRAWING[type];
      const age = sec - secAt(tick);
      return age >= 0 && age < lasts ? [{ type, x, y, z, radius }] : [];
    });
    return { players: players.sort((a, b) => layer(a) - layer(b)), grenades };
  }

  return { seconds, events: events(), frame };
}

/** Degrees to turn from one yaw to another, the short way round: -180 to 180. */
const turn = (from: number, to: number) => ((((to - from + 180) % 360) + 360) % 360) - 180;
