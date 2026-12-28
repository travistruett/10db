import { z } from 'zod';

// What a JSON Schema says about its fields, in the short words `action` prints and `do` splits an input by.

/** How far into nested objects a field's words go. */
const DEEPEST = 4;
/** How many choices of a list are named. */
const CHOICES = 12;

const Schemas = z.array(z.unknown()).optional();

/** The parts of a JSON Schema these words are made of; a schema that says none of them takes anything. */
const SchemaNode = z.looseObject({
  type: z.union([z.string(), z.array(z.string())]).optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
  required: z.array(z.string()).default([]),
  additionalProperties: z.unknown().optional(),
  items: z.unknown().optional(),
  enum: Schemas,
  anyOf: Schemas,
  oneOf: Schemas,
  allOf: Schemas,
  description: z.string().optional(),
});
type SchemaNode = z.infer<typeof SchemaNode>;

const ANYTHING: SchemaNode = { required: [] };

const nodeOf = (schema: unknown): SchemaNode => SchemaNode.safeParse(schema).data ?? ANYTHING;

export interface Field {
  readonly name: string;
  readonly required: boolean;
  readonly schema: unknown;
}

/** Two schemas for one field as one that takes either, under the first one's words. */
function either(a: unknown, b: unknown): unknown {
  if (JSON.stringify(a) === JSON.stringify(b)) return a;
  return { description: nodeOf(a).description, anyOf: [...(nodeOf(a).anyOf ?? [a]), b] };
}

/**
 * The fields an object that fits the schema may have. One that a choice of shapes shares takes what any of them
 * does, and is required when every one needs it.
 */
export function fieldsOf(schema: unknown): Field[] {
  const node = nodeOf(schema);
  const fields = new Map<string, Field>();
  const add = (field: Field) => {
    const held = fields.get(field.name);
    fields.set(field.name, {
      name: field.name,
      schema: held === undefined ? field.schema : either(held.schema, field.schema),
      required: field.required || held?.required === true,
    });
  };
  for (const [name, own] of Object.entries(node.properties ?? {}))
    add({ name, required: node.required.includes(name), schema: own });
  for (const part of node.allOf ?? []) fieldsOf(part).forEach(add);
  const choices = (node.anyOf ?? node.oneOf ?? []).map(fieldsOf);
  for (const field of choices.flat())
    add({
      ...field,
      required: choices.every((choice) => choice.some((f) => f.name === field.name && f.required)),
    });
  return [...fields.values()];
}

/** What a value that fits the schema looks like, on one line. */
export function shapeOf(schema: unknown, depth = 0): string {
  const node = nodeOf(schema);
  const inside = (each: unknown) => shapeOf(each, depth + 1);
  if ('const' in node) return JSON.stringify(node['const']);
  if (node.enum !== undefined) {
    const named = node.enum.slice(0, CHOICES).map((value) => JSON.stringify(value));
    return [...named, ...(node.enum.length > CHOICES ? ['…'] : [])].join(' | ');
  }
  const choices = node.anyOf ?? node.oneOf;
  if (choices !== undefined) return [...new Set(choices.map((c) => shapeOf(c, depth)))].join(' | ');
  if (node.allOf !== undefined) return node.allOf.map((part) => shapeOf(part, depth)).join(' & ');
  if (node.type === 'array') {
    const item = inside(node.items);
    return item.includes(' | ') ? `(${item})[]` : `${item}[]`;
  }
  if (node.type === 'object') {
    if (depth >= DEEPEST) return '{ … }';
    const fields = fieldsOf(node);
    if (fields.length > 0)
      return `{ ${fields.map((f) => `${f.name}${f.required ? '' : '?'}: ${inside(f.schema)}`).join(', ')} }`;
    return typeof node.additionalProperties === 'object'
      ? `{ [name]: ${inside(node.additionalProperties)} }`
      : '{ … }';
  }
  return node.type === undefined ? 'anything' : [node.type].flat().join(' | ');
}

/** The schema's own words about a field; empty when it has none. */
export const meaningOf = (schema: unknown): string =>
  (nodeOf(schema).description ?? '').replace(/\s+/g, ' ').trim();
