import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';

const PORT = 4173;
const URL = `http://127.0.0.1:${PORT}/`;

function waitForServer(timeoutMs = 30_000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(URL, (res) => {
        res.resume();
        resolve(true);
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error('Timed out waiting for Vite dev server'));
        } else {
          setTimeout(attempt, 250);
        }
      });
    };
    attempt();
  });
}

const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(PORT)], {
  stdio: 'ignore',
  detached: false,
});

let exitCode = 1;
try {
  await waitForServer();
  const res = spawnSync(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['playwright', 'test', ...process.argv.slice(2)],
    {
      stdio: 'inherit',
      shell: process.platform === 'win32',
      env: { ...process.env, PW_EXTERNAL_SERVER: '1' },
    },
  );
  exitCode = res.status ?? 1;
} finally {
  if (vite.pid) {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/F', '/T', '/PID', String(vite.pid)], { stdio: 'ignore' });
    } else {
      vite.kill('SIGKILL');
    }
  }
}

process.exit(exitCode);
