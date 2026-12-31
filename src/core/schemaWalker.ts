import { isSchemaObject } from './parser.js';
import type { JsonSchema, McpTool, ParameterAudit } from './types.js';

export interface SchemaWalkContext {
  path: string;
  depth: number;
  propertyName?: string;
  required: boolean;
  parent?: JsonSchema;
}

export type SchemaVisitor = (node: JsonSchema, ctx: SchemaWalkContext) => void;

/**
 * Cycle-safe recursive walker over JSON Schema keywords.
 */
export function walkSchema(
  schema: JsonSchema | undefined,
  visitor: SchemaVisitor,
  rootPath = 'inputSchema',
): void {
  if (!isSchemaObject(schema)) return;
  const active = new WeakSet<object>();

  function visit(
    node: JsonSchema,
    path: string,
    depth: number,
    propertyName: string | undefined,
    required: boolean,
    parent: JsonSchema | undefined,
  ): void {
    if (!isSchemaObject(node) || active.has(node)) return;
    active.add(node);

    try {
      visitor(node, { path, depth, propertyName, required, parent });

      const reqSet = new Set(Array.isArray(node.required) ? node.required : []);

      if (isSchemaObject(node.properties)) {
        for (const [key, propSchema] of Object.entries(node.properties)) {
          if (isSchemaObject(propSchema)) {
            visit(
              propSchema,
              `${path}.properties.${key}`,
              depth + 1,
              key,
              reqSet.has(key),
              node,
            );
          }
        }
      }

      if (isSchemaObject(node.patternProperties)) {
        for (const [pattern, propSchema] of Object.entries(node.patternProperties)) {
          if (isSchemaObject(propSchema)) {
            visit(
              propSchema,
              `${path}.patternProperties[${pattern}]`,
              depth + 1,
              pattern,
              false,
              node,
            );
          }
        }
      }

      if (isSchemaObject(node.additionalProperties)) {
        visit(
          node.additionalProperties,
          `${path}.additionalProperties`,
          depth + 1,
          undefined,
          false,
          node,
        );
      }

      if (node.items) {
        if (Array.isArray(node.items)) {
          node.items.forEach((item, idx) => {
            if (isSchemaObject(item)) {
              visit(item, `${path}.items[${idx}]`, depth + 1, undefined, false, node);
            }
          });
        } else if (isSchemaObject(node.items)) {
          visit(node.items, `${path}.items`, depth + 1, undefined, false, node);
        }
      }

      if (Array.isArray(node.prefixItems)) {
        node.prefixItems.forEach((item, idx) => {
          if (isSchemaObject(item)) {
            visit(item, `${path}.prefixItems[${idx}]`, depth + 1, undefined, false, node);
          }
        });
      }

      for (const combinator of ['allOf', 'anyOf', 'oneOf'] as const) {
        const list = node[combinator];
        if (Array.isArray(list)) {
          list.forEach((branch, idx) => {
            if (isSchemaObject(branch)) {
              visit(branch, `${path}.${combinator}[${idx}]`, depth + 1, undefined, false, node);
            }
          });
        }
      }

      for (const singleKey of ['not', 'if', 'then', 'else'] as const) {
        const branch = node[singleKey];
        if (isSchemaObject(branch)) {
          visit(branch, `${path}.${singleKey}`, depth + 1, undefined, false, node);
        }
      }

      for (const defKey of ['$defs', 'definitions'] as const) {
        const defs = node[defKey];
        if (isSchemaObject(defs)) {
          for (const [key, defSchema] of Object.entries(defs)) {
            if (isSchemaObject(defSchema)) {
              visit(defSchema, `${path}.${defKey}.${key}`, depth + 1, key, false, node);
            }
          }
        }
      }
    } finally {
      active.delete(node);
    }
  }

  visit(schema, rootPath, 0, undefined, false, undefined);
}

export function formatSchemaType(schema: JsonSchema): string {
  if (Array.isArray(schema.type)) {
    return schema.type.join(' | ');
  }
  if (typeof schema.type === 'string') {
    if (schema.type === 'array' && isSchemaObject(schema.items) && typeof schema.items.type === 'string') {
      return `array<${schema.items.type}>`;
    }
    return schema.type;
  }
  if (Array.isArray(schema.enum)) return 'enum';
  if (schema.const !== undefined) return 'const';
  if (typeof schema.$ref === 'string') return '$ref';
  if (Array.isArray(schema.oneOf)) return 'oneOf';
  if (Array.isArray(schema.anyOf)) return 'anyOf';
  if (Array.isArray(schema.allOf)) return 'allOf';
  return 'any';
}

export interface InspectedSchema {
  maxDepth: number;
  deepestPath: string;
  paramCount: number;
  requiredParamCount: number;
  optionalParamCount: number;
  parameters: ParameterAudit[];
}

/**
 * Inspects a tool's inputSchema to compute nesting depth, required/optional counts,
 * and per-parameter token audits.
 */
export function inspectToolSchema(
  tool: McpTool,
  countTokens: (text: string) => number,
  compactJson = true,
): InspectedSchema {
  const schema = tool.inputSchema;
  if (!isSchemaObject(schema)) {
    return {
      maxDepth: 0,
      deepestPath: 'inputSchema',
      paramCount: 0,
      requiredParamCount: 0,
      optionalParamCount: 0,
      parameters: [],
    };
  }

  let maxDepth = 0;
  let deepestPath = 'inputSchema';
  const parameters: ParameterAudit[] = [];

  walkSchema(schema, (node, ctx) => {
    if (ctx.depth > maxDepth) {
      maxDepth = ctx.depth;
      deepestPath = ctx.path;
    }

    // Collect named properties (skip $defs/definitions entries so we only audit tool parameters).
    if (
      ctx.propertyName !== undefined &&
      !ctx.path.includes('.$defs.') &&
      !ctx.path.includes('.definitions.') &&
      !ctx.path.includes('.patternProperties[')
    ) {
      const description = typeof node.description === 'string' ? node.description : '';
      const serialized = compactJson
        ? JSON.stringify({ [ctx.propertyName]: node })
        : JSON.stringify({ [ctx.propertyName]: node }, null, 2);
      const schemaTokens = countTokens(serialized);
      const descTokens = description ? countTokens(description) : 0;

      parameters.push({
        name: ctx.propertyName,
        path: ctx.path,
        type: formatSchemaType(node),
        required: ctx.required,
        depth: ctx.depth,
        description,
        descriptionChars: description.length,
        tokens: descTokens,
        schemaTokens,
      });
    }
  });

  // Top-level parameter counts drive MCP006 (too many optional parameters).
  const topProps = isSchemaObject(schema.properties) ? Object.keys(schema.properties) : [];
  const topRequiredSet = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((name) => topProps.includes(name))
      : [],
  );
  const requiredParamCount = topRequiredSet.size;
  const optionalParamCount = Math.max(0, topProps.length - requiredParamCount);

  return {
    maxDepth,
    deepestPath,
    paramCount: topProps.length,
    requiredParamCount,
    optionalParamCount,
    parameters: parameters.sort((a, b) => b.schemaTokens - a.schemaTokens),
  };
}
