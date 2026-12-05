import { createStubServer } from './stub-mw-api.mjs';
import { spawn } from 'node:child_process';
const s = createStubServer();
const url = await s.listen();
for (const mode of ['str-params', 'num-param', 'noCache', 'num-noCache']) {
  await new Promise((res) => {
    const c = spawn(`npx tsx evals/_probe.mts ${url} ${mode}`, { shell: true, env: process.env });
    c.stdout.on('data', (d) => process.stdout.write(String(d)));
    c.stderr.on('data', (d) => process.stdout.write('[err] ' + d));
    c.on('close', () => res());
  });
}
await s.close();
