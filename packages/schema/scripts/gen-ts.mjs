// Generates src/generated.ts from the shared JSON Schema.
import { readFile, writeFile } from 'node:fs/promises';
import { compile } from 'json-schema-to-typescript';

const schemaUrl = new URL('../schema/stormchaser.schema.json', import.meta.url);
const outUrl = new URL('../src/generated.ts', import.meta.url);

const schema = JSON.parse(await readFile(schemaUrl, 'utf8'));
// Hoist every $def to a named export by referencing it from the root.
schema.properties = {
  ...schema.properties,
  ...Object.fromEntries(Object.keys(schema.$defs).map((k) => [`_${k}`, { $ref: `#/$defs/${k}` }])),
};
const ts = await compile(schema, 'Stormchaser', {
  bannerComment:
    '/* eslint-disable */\n/** GENERATED from schema/stormchaser.schema.json. Do not edit; run `npm run build -w packages/schema`. */',
  additionalProperties: false,
  unreachableDefinitions: true,
  style: { singleQuote: true },
});
await writeFile(outUrl, ts);
console.log('wrote', outUrl.pathname);
