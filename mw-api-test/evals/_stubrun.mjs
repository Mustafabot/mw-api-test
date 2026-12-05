import { createStubServer } from './stub-mw-api.mjs';
import { writeFileSync } from 'node:fs';
const s = createStubServer();
const url = await s.listen();
writeFileSync('evals/_url.txt', url);
console.log('listening', url);
process.on('SIGTERM', async () => { await s.close(); process.exit(0); });
setTimeout(async () => { console.log('stub requests:', JSON.stringify(s.state.requests)); await s.close(); process.exit(0); }, 60000);
