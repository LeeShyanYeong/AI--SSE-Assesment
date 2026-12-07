// Port checks for local mode (blueprint §9.2, §9.5 contract 9): a start that
// finds a port taken fails at once and names the port. It never kills the
// process that holds it.
import net from 'node:net';

function accepts(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    socket.setTimeout(1_000);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => resolve(false));
  });
}

function canListen(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen({ port, exclusive: true }, () => {
      server.close(() => resolve(true));
    });
  });
}

/** True when something listens on the port, on IPv4 or IPv6 loopback, or it cannot be bound. */
export async function portInUse(port) {
  const [ipv4, ipv6] = await Promise.all([accepts('127.0.0.1', port), accepts('::1', port)]);
  return ipv4 || ipv6 || !(await canListen(port));
}

/** Throws with a message naming each port that is taken. */
export async function assertPortsFree(ports) {
  const taken = [];
  for (const { name, port } of ports) {
    if (await portInUse(port)) {
      taken.push(`Port ${port} (${name}) is already in use. Stop the process that holds it, or set ${name} to another port.`);
    }
  }
  if (taken.length > 0) {
    throw new Error(taken.join('\n'));
  }
}

/** A free TCP port chosen by the operating system. */
export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen({ port: 0, host: '127.0.0.1' }, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}
