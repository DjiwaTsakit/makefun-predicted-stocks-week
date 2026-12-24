// Entrypoint for make.fun predicted-stocks-week-01 (Node 22).
// The grader sandbox runs offline with no secrets: this copies the signed
// PREDICTED.json bind receipt to /output/PREDICTED.json and prints the
// strategy summary. The live bot itself is node/bot.mjs, run by the entrant
// against predicted.gg during the NYSE sessions.
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const receiptPath = join(here, 'PREDICTED.json');
const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));

mkdirSync('/output', { recursive: true });
copyFileSync(receiptPath, '/output/PREDICTED.json');

console.log('Cilacap Santa Steady Equities');
console.log('predicted.gg handle:', receipt.handle || receipt.agent_handle || '(see PREDICTED.json)');
console.log('basket: SPY 12% QQQ 11% DIA 7% IWM 5% GLD 6% XLP 4.5% XLV 4.5% (50% gross max)');
console.log('risk: day stop -0.35%, cumulative stop -0.90%, profit lock +0.60%, profit halt +1.10%');
console.log('sessions: 24 Dec half day, 28/29/30 Dec; flat into the 30 Dec 22:13 UTC deadline');
console.log('wrote /output/PREDICTED.json');
