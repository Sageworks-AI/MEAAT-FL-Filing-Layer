// Prints the JavaScript digest of the filing objects listed in the manifest:
// each object file is read, put in canonical JSON and hashed by the filing SDK.
// Usage: node filing/js/digest.mjs [path/to/manifest.json]
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson, sha256Hex, manifestDigest, loadManifest } from './filing-sdk.js';

const filing = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = path.resolve(process.argv[2] || path.join(filing, 'dist', 'manifest.json'));
const manifest = loadManifest(await readFile(manifestPath, 'utf8'));
const hashes = [];
for (const o of manifest.objects) {
  const obj = JSON.parse(await readFile(path.join(filing, o.file), 'utf8'));
  hashes.push(await sha256Hex(canonicalJson(obj)));
}
console.log(await manifestDigest(hashes));
