import { Agent, createServer, get, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server as NetServer } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { type ConnectionTracker, createShutdownHandler, trackConnections } from './shutdown.ts';

const timeoutMs = 20_000;

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('shutdown handler with a stubbed target', () => {
  const stubTarget = () => {
    let finishClose: (error?: Error) => void = () => undefined;
    return {
      stopListening: vi.fn((callback: (error?: Error) => void) => {
        finishClose = callback;
      }),
      closeIdle: vi.fn(),
      closeAll: vi.fn(),
      finishClose: (error?: Error) => finishClose(error),
    };
  };

  it('stops listening and exits 0 only after the connections have drained', () => {
    const target = stubTarget();
    const exit = vi.fn();

    createShutdownHandler(target, { timeoutMs, exit })('SIGTERM');

    expect(target.stopListening).toHaveBeenCalledOnce();
    expect(exit).not.toHaveBeenCalled();
    target.finishClose();
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  it('exits 1 when stopping the server fails', () => {
    const target = stubTarget();
    const exit = vi.fn();

    createShutdownHandler(target, { timeoutMs, exit })('SIGINT');
    target.finishClose(new Error('close failed'));

    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('ignores repeated signals while shutting down', () => {
    const target = stubTarget();
    const shutdown = createShutdownHandler(target, { timeoutMs, exit: vi.fn() });

    shutdown('SIGTERM');
    shutdown('SIGINT');

    expect(target.stopListening).toHaveBeenCalledOnce();
  });

  it('closes every connection and exits 1 when draining exceeds the time limit', () => {
    vi.useFakeTimers();
    const target = stubTarget();
    const exit = vi.fn();

    createShutdownHandler(target, { timeoutMs, exit })('SIGTERM');
    vi.advanceTimersByTime(timeoutMs - 1);
    expect(exit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(target.closeAll).toHaveBeenCalledOnce();
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('does not exit a second time when the server closes after the forced exit', () => {
    vi.useFakeTimers();
    const target = stubTarget();
    const exit = vi.fn();

    createShutdownHandler(target, { timeoutMs, exit })('SIGTERM');
    vi.advanceTimersByTime(timeoutMs);
    target.finishClose();

    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('does not force an exit after a clean close', () => {
    vi.useFakeTimers();
    const target = stubTarget();
    const exit = vi.fn();

    createShutdownHandler(target, { timeoutMs, exit })('SIGTERM');
    target.finishClose();
    vi.advanceTimersByTime(timeoutMs * 2);

    expect(target.closeAll).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledExactlyOnceWith(0);
  });

  it('keeps closing idle connections until the server has drained', () => {
    vi.useFakeTimers();
    const target = stubTarget();

    createShutdownHandler(target, { timeoutMs, exit: vi.fn() })('SIGTERM');
    vi.advanceTimersByTime(300);
    const sweeps = target.closeIdle.mock.calls.length;
    expect(sweeps).toBeGreaterThanOrEqual(2);
    target.finishClose();
    vi.advanceTimersByTime(1000);

    expect(target.closeIdle).toHaveBeenCalledTimes(sweeps);
  });
});

describe('connection tracking with a real HTTP server', () => {
  const servers: Server[] = [];
  const agents: Agent[] = [];

  afterEach(async () => {
    for (const agent of agents.splice(0)) agent.destroy();
    for (const server of servers.splice(0)) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  const listen = async (handler: Parameters<typeof createServer>[1]) => {
    const server = createServer(handler);
    servers.push(server);
    const tracker = trackConnections(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    return { server, tracker, url };
  };

  const setupShutdown = (server: Server, tracker: ConnectionTracker) => {
    const exit = vi.fn<(code: number) => void>();
    const shutdown = createShutdownHandler(
      {
        ...tracker,
        stopListening: (callback) => NetServer.prototype.close.call(server, callback),
      },
      { timeoutMs, exit },
    );
    return { exit, shutdown };
  };

  const request = (url: string, agent?: Agent) =>
    new Promise<IncomingMessage>((resolve, reject) => {
      get(url, { agent }, resolve).on('error', reject);
    });

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it('closes a keep-alive connection that has no unfinished response', async () => {
    const { tracker, url } = await listen((_request, response) => {
      response.end('ok');
    });
    const agent = new Agent({ keepAlive: true });
    agents.push(agent);
    const response = await request(url, agent);
    const { socket } = response;
    const closed = new Promise((resolve) => socket.once('close', resolve));
    response.resume();
    await new Promise((resolve) => response.once('end', resolve));
    await sleep(20);

    tracker.closeIdle();

    await closed;
  });

  it('keeps a connection whose handler has not answered yet', async () => {
    let answer: () => void = () => undefined;
    const { tracker, url } = await listen((_request, response) => {
      answer = () => response.end('late');
    });
    const pending = request(url);
    await vi.waitFor(() => expect(answer).not.toBe(undefined));
    await sleep(20);

    tracker.closeIdle();
    await sleep(100);
    answer();

    const response = await pending;
    let body = '';
    for await (const chunk of response) body += chunk;
    expect(body).toBe('late');
  });

  it('closes every connection, including unfinished ones, on closeAll', async () => {
    const { tracker, url } = await listen(() => undefined);
    const outcome = request(url).then(
      () => 'responded',
      () => 'reset',
    );
    await sleep(50);

    tracker.closeAll();

    expect(await outcome).toBe('reset');
  });

  it('delivers a large response to a slow reader in full before exiting', async () => {
    const body = Buffer.alloc(32 * 1024 * 1024, 97);
    const { server, tracker, url } = await listen((_request, response) => {
      response.end(body);
    });
    const { exit, shutdown } = setupShutdown(server, tracker);
    const response = await request(url);
    response.pause();
    let received = 0;
    const closedEarly = vi.fn();
    response.once('close', () => {
      if (received < body.length) closedEarly();
    });
    await sleep(100);

    shutdown('SIGTERM');
    await sleep(500);
    expect(closedEarly).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
    response.on('data', (chunk: Buffer) => {
      received += chunk.length;
    });
    response.resume();
    await new Promise((resolve) => response.once('end', resolve));

    expect(received).toBe(body.length);
    await vi.waitFor(() => expect(exit).toHaveBeenCalledExactlyOnceWith(0));
  });

  it('lets an in-flight request finish before exiting and refuses new connections', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const arrived = Promise.withResolvers<void>();
    const { server, tracker, url } = await listen((_request, response) => {
      arrived.resolve();
      void gate.then(() => response.end('done'));
    });
    const { exit, shutdown } = setupShutdown(server, tracker);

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
