export function allocateMinor(sums: readonly number[], discountMinor: number) {
  const total = sums.reduce((sum, value) => sum + value, 0);
  if (!total) return sums.map(() => 0);
  const target = Math.max(0, Math.min(total, discountMinor));
  const values = sums.map(value => { const scaled = BigInt(value) * BigInt(target); return { floor: Number(scaled / BigInt(total)), remainder: scaled % BigInt(total) }; });
  const order = values.map((value, index) => ({ ...value, index })).sort((left, right) => left.remainder === right.remainder ? left.index - right.index : left.remainder > right.remainder ? -1 : 1);
  for (let i = target - values.reduce((sum, value) => sum + value.floor, 0); i > 0; i--) values[order[i - 1]!.index]!.floor++;
  return values.map(value => value.floor);
}
