'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const serverPath = path.join(root, 'server.js');
const source = fs.readFileSync(serverPath, 'utf8');
const requireSpecs = [...source.matchAll(/require\(\s*(['"])(\.[^'"]+)\1\s*\)/g)].map((match) => match[2]);
const importSpecs = [...source.matchAll(/import\(\s*(['"])(\.\/src\/[^'"]+)\1\s*\)/g)].map((match) => match[2]);
const uniqueRequires = [...new Set(requireSpecs)];
const uniqueImports = [...new Set(importSpecs)];

if (uniqueRequires.length === 0) {
  console.error('server.js has no local require() calls to check');
  process.exit(1);
}

let failed = 0;
for (const spec of uniqueRequires) {
  try {
    const resolved = require.resolve(spec, { paths: [root] });
    require(resolved);
    console.log(`ok ${spec}`);
  } catch (err) {
    failed += 1;
    console.error(`MISSING ${spec}: ${err.message}`);
  }
}

for (const spec of uniqueImports) {
  const resolved = path.resolve(root, spec);
  if (!fs.existsSync(resolved)) {
    failed += 1;
    console.error(`MISSING dynamic import ${spec} (expected ${resolved})`);
    continue;
  }
  console.log(`ok dynamic ${spec}`);
}

if (failed > 0) {
  process.exit(1);
}
