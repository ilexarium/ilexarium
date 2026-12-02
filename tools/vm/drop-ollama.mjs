// The install test's copy of an older release's smoke test, without its Ollama install (an image
// of several GB; this tree's smoke test installs Navidrome only):
//   node drop-ollama.mjs <smoke.mjs>
import { readFileSync, writeFileSync } from 'node:fs';

const file = process.argv[2];
const text = readFileSync(file, 'utf8');
const start = text.indexOf("  const ollama = await installTemplate('ollama', 'ollama');");
if (start < 0) process.exit(0);
const end = text.indexOf("  console.log('\\nBacking up", start);
if (end < 0) {
  console.error(`${file}: the Ollama checks have no end this script knows`);
  process.exit(1);
}
writeFileSync(file, text.slice(0, start) + text.slice(end));
