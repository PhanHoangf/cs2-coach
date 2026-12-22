export const MATCH_DATA_VERSION = 3;

// Changing either of these needs a MATCH_DATA_VERSION bump; analysis reads SIGHTING_GAP_SEC
// for the placement "still running" check.
/** Tick step of the visibility sampling. */
export const VIS_STEP = 2;
/** Visibility samples less than this many seconds apart are merged into one sighting. */
export const SIGHTING_GAP_SEC = 3;
