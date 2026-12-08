/** Whether a property with this key appears anywhere inside a syntax node, at any depth. */
export function hasPropertyNamed(node: unknown, name: string): boolean {
  if (typeof node !== 'object' || node === null) return false;
  if (Array.isArray(node)) return node.some((child) => hasPropertyNamed(child, name));
  if (
    'type' in node &&
    node.type === 'Property' &&
    'key' in node &&
    typeof node.key === 'object' &&
    node.key !== null &&
    'name' in node.key &&
    node.key.name === name
  )
    return true;
  // `parent` points back up the tree.
  return Object.entries(node).some(
    ([key, child]) => key !== 'parent' && hasPropertyNamed(child, name),
  );
}
