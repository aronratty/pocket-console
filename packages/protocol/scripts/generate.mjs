import { compile } from 'json-schema-to-typescript';
import { readFile, writeFile } from 'node:fs/promises';
const schema = JSON.parse(await readFile(new URL('../schema.json', import.meta.url), 'utf8'));
await writeFile(new URL('../src/generated.ts', import.meta.url), await compile(schema, 'WireMessage', { bannerComment: '/* Generated from schema.json. Run pnpm protocol:generate. */', additionalProperties: false, ignoreMinAndMaxItems: true }));
