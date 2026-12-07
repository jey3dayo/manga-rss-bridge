import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createShutdownHandler } from './shutdown.ts';

const timeoutMs = 20_000;

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('shutdown handler with a stubbed server', () => {
  const stubServer = () => {
    let finishClose: (error?: Error) => void = () => undefined;
    return {
      close: vi.fn((callback: (error?: Error) => void) => {
        finishClose = callback;
      }),
      closeAllConnections: vi.fn(),
      closeIdleConnections: vi.fn(),
      finishClose: (error?: Error) => finishClose(error),
    };
  };

  it('stops accepting connections and exits 0 only after the server has drained', () => {
    const server = stubServer();
    const exit = vi.fn();

    createShutdownHandler(server, { timeoutMs, exit })('SIGTERM');

    expect(server.close).toHaveBeenCalledOnce();
    expect(exit).not.toHaveBeenCalled();
    server.finishClose();
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  it('exits 1 when closing the server fails', () => {
    const server = stubServer();
    const exit = vi.fn();

    createShutdownHandler(server, { timeoutMs, exit })('SIGINT');
    server.finishClose(new Error('close failed'));

    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('ignores repeated signals while shutting down', () => {
    const server = stubServer();
    const shutdown = createShutdownHandler(server, { timeoutMs, exit: vi.fn() });

    shutdown('SIGTERM');
    shutdown('SIGINT');

    expect(server.close).toHaveBeenCalledOnce();
  });

  it('force-closes connections and exits 1 when draining exceeds the time limit', () => {
    vi.useFakeTimers();
    const server = stubServer();
    const exit = vi.fn();

    createShutdownHandler(server, { timeoutMs, exit })('SIGTERM');
    vi.advanceTimersByTime(timeoutMs - 1);
    expect(exit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(server.closeAllConnections).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('keeps closing idle keep-alive connections until the server has drained', () => {
    vi.useFakeTimers();
    const server = stubServer();

    createShutdownHandler(server, { timeoutMs, exit: vi.fn() })('SIGTERM');
    vi.advanceTimersByTime(300);
    const sweeps = server.closeIdleConnections.mock.calls.length;
    expect(sweeps).toBeGreaterThanOrEqual(2);
    server.finishClose();
    vi.advanceTimersByTime(1000);

    expect(server.closeIdleConnections).toHaveBeenCalledTimes(sweeps);
  });

  it('cancels the time limit once the server has drained', () => {
    vi.useFakeTimers();
    const server = stubServer();
    const exit = vi.fn();

    createShutdownHandler(server, { timeoutMs, exit })('SIGTERM');
    server.finishClose();
    vi.advanceTimersByTime(timeoutMs * 2);

    expect(server.closeAllConnections).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });
});

describe('shutdown handler with a real HTTP server', () => {
  const listen = async (handler: Parameters<typeof createServer>[1]): Promise<Server> => {
    const server = createServer(handler);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return server;
  };
  const urlOf = (server: Server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;

  it('lets an in-flight request finish before exiting and refuses new connections', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const arrived = Promise.withResolvers<void>();
    const server = await listen((_request, response) => {
      arrived.resolve();
      void gate.then(() => response.end('done'));
    });
    const url = urlOf(server);
    const exit = vi.fn<(code: number) => void>();
    const shutdown = createShutdownHandler(server, { timeoutMs, exit });

    const inFlight = fetch(url);
    await arrived.promise;
    shutdown('SIGTERM');

    await vi.waitFor(async () => {
      await expect(fetch(url)).rejects.toThrow();
    });
    expect(exit).not.toHaveBeenCalled();
    release();
    expect(await (await inFlight).text()).toBe('done');
    await vi.waitFor(() => expect(exit).toHaveBeenCalledExactlyOnceWith(0));
  });
});
