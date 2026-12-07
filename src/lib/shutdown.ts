import { LOG_EVENTS } from '../constants/server.ts';

type ShutdownServer = {
  close: (callback: (error?: Error) => void) => unknown;
  closeAllConnections?: () => void;
  closeIdleConnections?: () => void;
};

type ShutdownOptions = {
  timeoutMs: number;
  exit: (code: number) => void;
};

const IDLE_SWEEP_INTERVAL_MS = 100;

export const createShutdownHandler = (
  server: ShutdownServer,
  { timeoutMs, exit }: ShutdownOptions,
): ((signal: NodeJS.Signals) => void) => {
  let shuttingDown = false;
  return (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(LOG_EVENTS.shutdownStarted, { signal });
    const idleSweep = setInterval(() => server.closeIdleConnections?.(), IDLE_SWEEP_INTERVAL_MS);
    const forceTimer = setTimeout(() => {
      console.error(LOG_EVENTS.shutdownForced, { timeoutMs });
      clearInterval(idleSweep);
      server.closeAllConnections?.();
      exit(1);
    }, timeoutMs);
    server.close((error) => {
      clearTimeout(forceTimer);
      clearInterval(idleSweep);
      exit(error ? 1 : 0);
    });
  };
};
