import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after } from "node:test";

export function daemonEndpointFixture(prefix: string) {
  const cleanups: Array<() => void> = [];
  after(() => {
    for (const cleanup of cleanups.reverse()) {
      try {
        cleanup();
      } catch {
        // A listener or directory may already have been removed by the case.
      }
    }
  });

  function tempDir(): string {
    const directory = mkdtempSync(path.join(tmpdir(), `${prefix}-`));
    cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
    return directory;
  }

  function addressFor(directory: string, name: string): string {
    return process.platform === "win32"
      ? path.join("\\\\.\\pipe", `${prefix}-${name}-${process.pid}`)
      : path.join(directory, `${name}.sock`);
  }

  async function listenOn(address: string, onConnection?: (socket: Socket) => void): Promise<Server> {
    const server = createServer(onConnection);
    // Register before binding so a failed assertion cannot strand a listener.
    cleanups.push(() => server.close());
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(address, resolve);
    });
    return server;
  }

  return { tempDir, addressFor, listenOn };
}

export function closeEndpoint(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}
