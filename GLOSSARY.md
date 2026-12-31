# CS2 Coach

A local reviewer of CS2 demos: it parses a match and coaches one of its players on it.

## Language

### Insights

**Insights**:
What the app says about one player across all their ready demos, such as recurring Death Tags, worst places and recent form.
_Avoid_: History (that is the list of demos), stats

**Map Briefing**:
What Insights says about one map the player has played, to read before queuing it. Its weaker side is the one with the lower round win rate, not the one with more deaths.

### Players

**Viewed Player**:
The player a match is read for: the signed-in player, or one they pick for a demo they aren't in.
_Avoid_: Subject, me (when it may be another player)

**Lobby**:
The other players of a match, teammates and enemies, without the player it is compared with. Over several matches it is all of them pooled.
_Avoid_: Match average (that includes the player)

### Coaching

**Coach Review**:
The coaching kept for one demo from one player's point of view: the report and the follow-up chat about it.
_Avoid_: Coach state, coaching session

**Coach Turn**:
One stored message of a **Coach Review**: the report, a question or an answer.

**Coach Exchange**:
One request to the coach and its answer, from asking to a stored result or a failure. A report exchange stores one **Coach Turn**, and a chat exchange stores two.
_Avoid_: Coach turn, round (that is a round of the match)

### Deaths

**Death Tag**:
A heuristic reason attached to one death of a player, such as untraded or isolated. It is evidence, not proof.

**Trade**:
A kill of the killer by the victim's side soon enough to count as an answer to the death.
_Avoid_: Refrag

**Trade Chance**:
A teammate's death to an enemy while the player is alive. It is close when the player stood near the victim.

**Opening Death**:
The first death of a round. Its kill is the opening kill.
_Avoid_: First blood, entry death

**Opening Duel**:
The first kill of a round, for the player who got it (won) and the one who died to it (lost).
_Avoid_: Entry, first fight

### Rounds

**Clutch**:
A round in which the player becomes the last one alive on their team with at least one enemy left, whether they win it or not.

**Buy**:
What a team spent on a round, by its average equipment at the start: eco, force or full.
_Avoid_: Economy (that is the money left over time)

**Pistol Round**:
The first round of a half, when the team's average equipment is below a force buy. An overtime half starts with money and has none.

**Post-plant**:
A round on T side in which the bomb was planted. The same round is a **Retake** for the CT side.

**Landing**:
Where a grenade went off, not where it was thrown from. A molotov that never burned has none.
_Avoid_: Throw, detonation (that is the parser's record of it)

**Heat Map**:
Where the **Viewed Player** spent their time alive in one match, brighter where they stayed longer.
_Avoid_: Death map (that shows one death)

**2D Breakdown**:
One round played back from above: where every player was and looked at each moment, with the kills and **Landings**.
_Avoid_: Film, 2D replay (a Valve replay is the demo file)

**Track**:
How one player moved in one round while alive, as evenly spaced samples of place and view angle.
_Avoid_: Path, positions (those are the **Heat Map**'s, one per second)

**Callout**:
A named place on a map, as the demo gives it.
