# CS2 Coach

A local reviewer of CS2 demos: it parses a match and coaches one of its players on it.

## Language

### Insights

**Insights**:
What the app says about one player across all their ready demos, such as recurring Death Tags, worst places and recent form.
_Avoid_: History (that is the list of demos), stats

### Players

**Viewed Player**:
The player a match is read for: the signed-in player, or one they pick for a demo they aren't in.
_Avoid_: Subject, me (when it may be another player)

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

### Rounds

**Clutch**:
A round in which the player becomes the last one alive on their team with at least one enemy left, whether they win it or not.

**Callout**:
A named place on a map, as the demo gives it.
