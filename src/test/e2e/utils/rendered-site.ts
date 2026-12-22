import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..');

export const BUILD_OUTPUT_DIR = path.join(REPO_ROOT, 'out');
export const hasBuildOutput: boolean = fs.existsSync(BUILD_OUTPUT_DIR);

const RENDER_SCRIPT = path.join(REPO_ROOT, 'scripts', 'render-runtime-config.mjs');
const SERVE_BIN = path.join(REPO_ROOT, 'node_modules', '.bin', 'serve');

export interface RenderedSite {
  targetDir: string;
  port: number;
  env: Record<string, string>;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        server.close(() => reject(new Error('could not determine a free port')));
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

export async function resolveSite(
  name: string,
  env: Record<string, string>
): Promise<RenderedSite> {
  return {
    env,
    targetDir: fs.mkdtempSync(path.join(os.tmpdir(), `runtime-config-e2e-${name}-`)),
    port: await getFreePort(),
  };
}

export function runRenderStep(site: RenderedSite): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('node', [RENDER_SCRIPT, BUILD_OUTPUT_DIR, site.targetDir], {
      env: { ...process.env, ...site.env },
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('exit', code => {
      if (code === 0) resolve();
      else reject(new Error(`render-runtime-config.mjs exited with code ${String(code)}`));
    });
  });
}

function pollUntilAnswering(port: number, deadline: number): Promise<void> {
  return fetch(`http://localhost:${port}/`)
    .then(() => undefined)
    .catch(error => {
      if (Date.now() > deadline) throw error;
      return new Promise<void>(resolve => {
        setTimeout(() => resolve(pollUntilAnswering(port, deadline)), 250);
      });
    });
}

function waitForExit(child: ChildProcess): Promise<never> {
  return new Promise((_resolve, reject) => {
    child.once('error', error => {
      reject(new Error(`serve failed to start: ${error.message}`));
    });
    child.once('exit', (code, signal) => {
      reject(
        new Error(
          `serve exited before it started answering requests (code=${String(code)}, signal=${String(signal)})`
        )
      );
    });
  });
}

export async function startServer(site: RenderedSite): Promise<ChildProcess> {
  const server = spawn(SERVE_BIN, ['-l', String(site.port), site.targetDir], {
    stdio: 'inherit',
  });
  const exited = waitForExit(server);
  exited.catch(() => undefined);
  try {
    await Promise.race([pollUntilAnswering(site.port, Date.now() + 15000), exited]);
  } catch (error) {
    server.kill();
    throw error;
  }
  return server;
}

export function stopServer(server: ChildProcess | undefined): void {
  server?.kill();
}
