// @ts-check
// The daemon owns the terminal's existing threads. Connect locally without exposing its control socket to the browser.
import { spawn } from 'node:child_process';
import { Agent } from 'node:http';
import { connect } from 'node:net';
import { join } from 'node:path';
import { Duplex } from 'node:stream';
import { WebSocket } from 'ws';

/**
 * On Windows Codex's own proxy speaks to the daemon's Unix socket. It passes through the WebSocket handshake too.
 * @param {string} home
 */
export function connectCodex(home) {
  const agent = new Agent();
  const socket = join(home, 'app-server-control', 'app-server-control.sock');
  agent.createConnection = () => {
    if (process.platform !== 'win32') return connect(socket);
    const exe = join(home, 'packages', 'app-server-daemon', 'current', 'bin', 'codex.exe');
    const proxy = spawn(exe, ['app-server', 'proxy', '--sock', socket], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const stream = Duplex.from({ readable: proxy.stdout, writable: proxy.stdin });
    proxy.on('error', (error) => stream.destroy(error));
    stream.once('close', () => proxy.kill());
    return stream;
  };
  const client = new WebSocket('ws://localhost/', { agent, perMessageDeflate: false });
  client.once('close', () => agent.destroy());
  return client;
}
