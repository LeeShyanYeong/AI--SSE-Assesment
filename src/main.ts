/**
 * Process entry point: read configuration, start the server, apply migrations,
 * and stop cleanly on a signal or when a parent launcher goes away.
 */
import { ConfigError, loadConfig } from './config.js';
import { createLogger } from './platform/logging/index.js';
import { createServer } from './server.js';

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    }
    throw error;
  }

  const logger = createLogger(config.logLevel);
  const server = await createServer(config, logger);

  let stopping = false;
  const stop = async (reason: string, exitCode = 0): Promise<void> => {
    if (stopping) {
      return;
    }
    stopping = true;
    logger.info({ reason }, 'stopping');
    try {
      await server.close();
    } finally {
      process.exit(exitCode);
    }
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) {
    process.on(signal, () => void stop(signal));
  }
  // A launcher that spawns the app with an IPC channel (local mode) stops it by going away.
  if (process.send !== undefined) {
    process.on('disconnect', () => void stop('launcher disconnected'));
  }

  await server.app.listen({ host: config.host, port: config.port });
  try {
    await server.migrate();
  } catch (error) {
    logger.fatal({ err: error }, 'migrations could not be applied');
    await stop('migration failure', 1);
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`Fatal: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exit(1);
});
