/** `map` with `key` set, its oldest entry dropped past `kept`. */
export function remember<V>(map: Map<string, V>, key: string, value: V, kept: number): void {
  map.set(key, value);
  if (map.size > kept) {
    const oldest = map.keys().next();
    if (oldest.done !== true) map.delete(oldest.value);
  }
}
