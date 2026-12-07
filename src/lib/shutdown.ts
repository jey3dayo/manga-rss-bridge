import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { LOG_EVENTS } from '../constants/server.ts';

type ConnectionSource = Pick<Server, 'on'>;

export type ConnectionTracker = {
  closeIdle: () => void;
  closeAll: () => void;
};

export const trackConnections = (server: ConnectionSource): ConnectionTracker => {
  const unfinishedResponses = new Map<Socket, number>();
  server.on('connection', (socket: Socket) => {
    unfinishedResponses.set(socket, 0);
    socket.once('close', () => unfinishedResponses.delete(socket));
  });
  server.on('request', (request: IncomingMessage, response: ServerResponse) => {
    const { socket } = request;
    unfinishedResponses.set(socket, (unfinishedResponses.get(socket) ?? 0) + 1);
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      const remaining = unfinishedResponses.get(socket);
      if (remaining !== undefined) unfinishedResponses.set(socket, remaining - 1);
    };
    response.once('finish', settle);
    response.once('close', settle);
  });
  return {
    closeIdle: () => {
      for (const [socket, unfinished] of unfinishedResponses) {
        if (unfinished === 0) socket.destroySoon();
      }
    },
    closeAll: () => {
      for (const socket of unfinishedResponses.keys()) socket.destroy();
    },
  };
};

type ShutdownTarget = ConnectionTracker & {
  stopListening: (callback: (error?: Error) => void) => unknown;
};

type ShutdownOptions = {
  timeoutMs: number;
  exit: (code: number) => void;
};

const IDLE_SWEEP_INTERVAL_MS = 100;

export const createShutdownHandler = (
  target: ShutdownTarget,
  { timeoutMs, exit }: ShutdownOptions,
): ((signal: NodeJS.Signals) => void) => {
  let shuttingDown = false;
  let exited = false;
  const finish = (code: number, timers: NodeJS.Timeout[]) => {
    if (exited) return;
    exited = true;
    for (const timer of timers) clearTimeout(timer);
    exit(code);
  };
  return (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(LOG_EVENTS.shutdownStarted, { signal });
    const idleSweep = setInterval(target.closeIdle, IDLE_SWEEP_INTERVAL_MS);
    const forceTimer = setTimeout(() => {
      if (exited) return;
      console.error(LOG_EVENTS.shutdownForced, { timeoutMs });
      target.closeAll();
      finish(1, [idleSweep, forceTimer]);
    }, timeoutMs);
    target.stopListening((error) => finish(error ? 1 : 0, [idleSweep, forceTimer]));
    target.closeIdle();
  };
};
