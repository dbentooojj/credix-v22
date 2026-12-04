export function splitExtraCents(extraCents: number, installmentIds: number[]): Map<number, number> {
  const ids = [...installmentIds].sort((left, right) => left - right);
  const each = Math.floor(extraCents / ids.length);
  const remainder = extraCents % ids.length;
  return new Map(ids.map((id, index) => [id, each + (index < remainder ? 1 : 0)]));
}
