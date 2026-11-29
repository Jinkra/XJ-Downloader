// electron (RUN_AS_NODE) tests/asar-ver.cjs <app.asar path>
const path = require('node:path');
const asar = require(path.join(process.cwd(), 'node_modules', '@electron', 'asar'));
console.log(JSON.parse(asar.extractFile(process.argv[2], 'package.json').toString()).version);
