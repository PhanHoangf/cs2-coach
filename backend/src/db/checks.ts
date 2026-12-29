// Value checks and the row mapping shared by the codecs.
// The migrations keep their own frozen copies.

export type Check = (v: unknown) => boolean;

export const isObject = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

export const isString: Check = (v) => typeof v === 'string';
export const isInteger: Check = (v) => Number.isSafeInteger(v);
export const isDate: Check = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
export const isStrings: Check = (v) => Array.isArray(v) && v.every(isString);
export const isIntegers: Check = (v) => Array.isArray(v) && v.every(isInteger);
export const isOneOf =
  (values: readonly unknown[]): Check =>
  (v) =>
    values.includes(v);
export const orNull =
  (check: Check): Check =>
  (v) =>
    v === null || check(v);

/** The columns for `keys`. An absent field of `value` is null. */
export function toColumns<C>(keys: readonly (keyof C & string)[], value: object): C {
  const source = value as Record<string, unknown>;
  return Object.fromEntries(keys.map((k) => [k, source[k] ?? null])) as C;
}

/** The inverse of `toColumns`: a null column is left out. */
export function fromColumns<T>(keys: readonly string[], columns: object): T {
  const source = columns as Record<string, unknown>;
  return Object.fromEntries(keys.filter((k) => source[k] != null).map((k) => [k, source[k]])) as T;
}
