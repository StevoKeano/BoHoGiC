import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

test('package.json exists and sets "type": "module"', () => {
  const pkgPath = join(root, 'package.json');
  assert.ok(existsSync(pkgPath), 'package.json should exist');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  assert.equal(pkg.type, 'module');
});

test('src/ directory exists', () => {
  const srcPath = join(root, 'src');
  assert.ok(existsSync(srcPath), 'src/ should exist');
  assert.ok(statSync(srcPath).isDirectory(), 'src/ should be a directory');
});

test('cloudflare/ directory exists', () => {
  const cfPath = join(root, 'cloudflare');
  assert.ok(existsSync(cfPath), 'cloudflare/ should exist');
  assert.ok(statSync(cfPath).isDirectory(), 'cloudflare/ should be a directory');
});
