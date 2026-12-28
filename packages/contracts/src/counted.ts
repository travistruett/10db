/** A count and its noun, singular for one: "1 task", "3 tasks". */
export function counted(n: number, one: string, many = `${one}s`): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}
