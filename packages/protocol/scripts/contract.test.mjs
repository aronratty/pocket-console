import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { compile } from 'json-schema-to-typescript';
const read = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
const schema = JSON.parse(await read('schema.json'));
const validate = new Ajv({ strict: false }).compile(schema);
const fixtures = JSON.parse(await read('fixtures.json'));
test('client requests obey the shared contract', () => {
  for (const message of fixtures.valid) assert.ok(validate(message), JSON.stringify(validate.errors));
  for (const message of fixtures.invalid) assert.equal(validate(message), false, JSON.stringify(message));
});
test('server wire examples obey the same contract', async () => {
  for (const message of JSON.parse(await read('server-fixtures.json'))) assert.ok(validate(message), JSON.stringify(validate.errors));
});
test('generated TypeScript is current', async () => {
  const expected = await compile(schema, 'WireMessage', { bannerComment: '/* Generated from schema.json. Run pnpm protocol:generate. */', additionalProperties: false, ignoreMinAndMaxItems: true });
  assert.equal(await read('src/generated.ts'), expected, 'Run pnpm protocol:generate after schema edits.');
});
