/** Replaces every known secret with ***. Shorter values are ignored so normal text isn't mangled. */
export function redactSecrets(text: string, secrets: (string | null | undefined)[]): string {
  let out = text ?? '';
  for (const s of secrets) if (s && s.length >= 6) out = out.split(s).join('***');
  return out;
}
