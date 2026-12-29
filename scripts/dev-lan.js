import { spawn } from 'node:child_process';

const env = { ...process.env, HOST: '0.0.0.0' };
const commands = [
  ['api', ['server/index.js']],
  ['web', ['node_modules/vite/bin/vite.js', '--host', '0.0.0.0']]
];
const children = commands.map(([label, args]) => {
  const child = spawn(process.execPath, args, { env, stdio: 'inherit' });
  child.on('exit', (code) => {
    if (code && code !== 0) console.error(`${label} process exited with code ${code}`);
    for (const other of children) if (other !== child && !other.killed) other.kill('SIGTERM');
  });
  return child;
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    for (const child of children) if (!child.killed) child.kill(signal);
  });
}
