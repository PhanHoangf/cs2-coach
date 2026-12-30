/** 400 -> '6:40'. Seconds are cut off, not rounded. */
export const clock = (sec: number) =>
  `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
