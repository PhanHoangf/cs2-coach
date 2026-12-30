/** 'de_mirage' -> 'Mirage'. */
export const prettyMap = (m: string) => m.replace(/^de_/, '').replace(/^\w/, (c) => c.toUpperCase());
