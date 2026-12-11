/** Empty fields are null. Never coerce incomplete or malformed amounts to zero. */
export function parseFigure(
  input: string,
  kind: "amount" | "percent",
): number | null | undefined {
  const raw = input.trim();
  if (!raw) return null;
  const match = kind === "amount"
    ? /^\$?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)$/.exec(raw)
    : /^(\d+(?:\.\d{1,2})?)%?$/.exec(raw);
  if (!match) return undefined;
  const value = Number(match[1].replaceAll(",", ""));
  return value <= (kind === "amount" ? 9_999_999_999.99 : 100) ? value : undefined;
}
