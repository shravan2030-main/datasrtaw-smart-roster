import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const API_PORT = 3002;
const VITE_PORT = 4174;
const API_HEALTH_URL = `http://127.0.0.1:${API_PORT}/api/v1/health`;
const VITE_URL = `http://127.0.0.1:${VITE_PORT}/`;
const PG_BIN = 'C:\\Program Files\\PostgreSQL\\18\\bin';
const PG_PORT = 55433;

function waitForHttp(url, timeoutMs = 45_000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve(true);
        } else if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for healthy ${url} (status ${res.statusCode})`));
        } else {
          setTimeout(attempt, 250);
        }
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for ${url}`));
        } else {
          setTimeout(attempt, 250);
        }
      });
    };
    attempt();
  });
}

function killTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' });
  } else {
    child.kill('SIGKILL');
  }
}

let pgDir = null;
let apiProc = null;
let viteProc = null;
let exitCode = 1;

try {
  let dbUrl = process.env.TEST_DATABASE_URL;
  if (!dbUrl) {
    pgDir = path.join(os.tmpdir(), `ds_api_e2e_pg_${Date.now()}`);
    fs.mkdirSync(pgDir, { recursive: true });

    const init = spawnSync(
      path.join(PG_BIN, 'initdb.exe'),
      ['-D', pgDir, '-U', 'postgres', '-A', 'trust', '-E', 'UTF8', '--no-instructions'],
      { stdio: 'pipe' },
    );
    if (init.status !== 0) {
      throw new Error(`initdb failed: ${init.stderr?.toString()}`);
    }

    const startPg = spawnSync(
      path.join(PG_BIN, 'pg_ctl.exe'),
      ['-D', pgDir, '-l', path.join(pgDir, 'pg.log'), '-o', `-p ${PG_PORT} -h 127.0.0.1`, 'start'],
      { stdio: 'ignore' },
    );
    if (startPg.status !== 0) {
      const logTxt = fs.existsSync(path.join(pgDir, 'pg.log'))
        ? fs.readFileSync(path.join(pgDir, 'pg.log'), 'utf-8')
        : '';
      throw new Error(`pg_ctl start failed (exit ${startPg.status}): ${logTxt}`);
    }

    const createdb = spawnSync(
      path.join(PG_BIN, 'createdb.exe'),
      ['-h', '127.0.0.1', '-p', String(PG_PORT), '-U', 'postgres', 'datastraw_e2e_api'],
      { stdio: 'pipe' },
    );
    if (createdb.status !== 0) {
      throw new Error(`createdb failed: ${createdb.stderr?.toString()}`);
    }

    dbUrl = `postgresql://postgres@127.0.0.1:${PG_PORT}/datastraw_e2e_api`;
  }

  // Run migrations + seed against isolated E2E PostgreSQL database
  const serverEnv = {
    ...process.env,
    NODE_ENV: 'test',
    PORT: String(API_PORT),
    CORS_ORIGIN: `http://127.0.0.1:${VITE_PORT}`,
    DATABASE_URL: dbUrl,
    PG_SSL: 'false',
    JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('base64url'),
    JWT_REFRESH_SECRET: crypto.randomBytes(48).toString('base64url'),
    JWT_ACCESS_TTL: '6s',
    COOKIE_SECURE: 'false',
  };

  const seedRun = spawnSync(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['--prefix', 'server', 'run', 'seed'],
    { stdio: 'inherit', shell: process.platform === 'win32', env: serverEnv },
  );
  if (seedRun.status !== 0) {
    throw new Error('Failed to migrate & seed E2E PostgreSQL database');
  }

  // Start compiled Express API server
  apiProc = spawn(process.execPath, ['server/dist/server.mjs'], {
    stdio: 'ignore',
    env: serverEnv,
  });
  await waitForHttp(API_HEALTH_URL);

  // Start Vite frontend in API Mode pointing to the live Express API
  viteProc = spawn(
    process.execPath,
    ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(VITE_PORT)],
    {
      stdio: 'ignore',
      env: {
        ...process.env,
        VITE_API_BASE_URL: `http://127.0.0.1:${API_PORT}/api/v1`,
      },
    },
  );
  await waitForHttp(VITE_URL);

  const pw = spawnSync(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['playwright', 'test', '--config=playwright.api.config.ts', ...process.argv.slice(2)],
    {
      stdio: 'inherit',
      shell: process.platform === 'win32',
      env: {
        ...process.env,
        E2E_API_URL: `http://127.0.0.1:${API_PORT}/api/v1`,
        E2E_DATABASE_URL: dbUrl,
      },
    },
  );
  exitCode = pw.status ?? 1;
} finally {
  killTree(viteProc);
  killTree(apiProc);
  if (pgDir) {
    spawnSync(path.join(PG_BIN, 'pg_ctl.exe'), ['-D', pgDir, 'stop'], { stdio: 'ignore' });
    fs.rmSync(pgDir, { recursive: true, force: true });
  }
}

process.exit(exitCode);
