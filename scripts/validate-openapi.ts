import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * Structural validation of docs/openapi.yaml. This is not a full OpenAPI
 * validator; it catches the mistakes that matter for review: unparsable YAML,
 * missing paths, and dangling component references.
 */

const file = 'docs/openapi.yaml';
const document = parse(readFileSync(file, 'utf8')) as Record<string, unknown>;

const errors: string[] = [];

const openapi = document.openapi;
if (typeof openapi !== 'string' || !openapi.startsWith('3.')) {
  errors.push('openapi must be a 3.x version string');
}

const paths = document.paths;
if (typeof paths !== 'object' || paths === null) {
  errors.push('paths is missing');
}

const refs: string[] = [];
JSON.stringify(document, (key, value: unknown) => {
  if (key === '$ref' && typeof value === 'string') {
    refs.push(value);
  }
  return value;
});

function resolve(ref: string): unknown {
  const parts = ref.replace(/^#\//, '').split('/');
  let current: unknown = document;
  for (const part of parts) {
    if (typeof current !== 'object' || current === null) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

for (const ref of refs) {
  if (!ref.startsWith('#/')) {
    errors.push(`external ref not allowed: ${ref}`);
    continue;
  }
  if (resolve(ref) === undefined) {
    errors.push(`dangling ref: ${ref}`);
  }
}

const pathCount = typeof paths === 'object' && paths !== null ? Object.keys(paths).length : 0;
const schemas = (document.components as { schemas?: Record<string, unknown> } | undefined)?.schemas;
const schemaCount = schemas === undefined ? 0 : Object.keys(schemas).length;

if (errors.length > 0) {
  console.error(`OpenAPI validation failed:\n- ${errors.join('\n- ')}`);
  process.exit(1);
}

console.log(
  `OpenAPI validation passed: ${pathCount} paths, ${schemaCount} schemas, ${refs.length} refs`,
);
