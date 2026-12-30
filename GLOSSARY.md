# CS2 Coach

A local reviewer of CS2 demos: it parses a match and coaches one of its players on it.

## Language

### Coaching

**Coach Review**:
The coaching kept for one demo from one player's point of view: the report and the follow-up chat about it.
_Avoid_: Coach state, coaching session

**Coach Turn**:
One stored message of a **Coach Review**: the report, a question or an answer.

**Coach Exchange**:
One request to the coach and its answer, from asking to a stored result or a failure. A report exchange stores one **Coach Turn**, and a chat exchange stores two.
_Avoid_: Coach turn, round (that is a round of the match)
