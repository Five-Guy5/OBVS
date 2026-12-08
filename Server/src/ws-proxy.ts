import type { IncomingMessage, Server } from "node:http";
import { connect } from "node:net";
import type { Duplex } from "node:stream";

export interface UpgradeRoute {
  /** Exact HTTP path accepted on the public server. */
  path: string;
  /** Fixed internal target; never taken from a request. */
  host: string;
  port: number;
}

/**
 * Expose the standalone ingest and broadcast sockets on the admin server's
 * origin. The overlay and remote Client then need one public port and no
 * public WebSocket URL configuration (S.3, S.5).
 */
export function attachUpgradeProxy(server: Server, routes: readonly UpgradeRoute[]): void {
  const byPath = new Map(routes.map((route) => [route.path, route]));
  const open = new Set<Duplex>();

  server.on("upgrade", (request, socket, head) => {
    const route = byPath.get(pathOf(request));

    if (route === undefined) {
      reject(socket, 404, "Not Found");
      return;
    }

    const upstream = connect(route.port, route.host);
    open.add(socket);
    open.add(upstream);
    socket.once("close", () => open.delete(socket));
    upstream.once("close", () => open.delete(upstream));

    let connected = false;
    upstream.once("connect", () => {
      connected = true;
      upstream.write(handshake(request, route));
      if (head.length > 0) {
        upstream.write(head);
      }
      socket.pipe(upstream);
      upstream.pipe(socket);
    });

    upstream.once("error", () => {
      if (connected) {
        socket.destroy();
      } else {
        reject(socket, 502, "Bad Gateway");
      }
    });

    socket.once("error", () => upstream.destroy());
  });

  server.on("close", () => {
    for (const socket of open) {
      socket.destroy();
    }
    open.clear();
  });
}

function handshake(request: IncomingMessage, route: UpgradeRoute): string {
  const lines = [`${request.method ?? "GET"} ${request.url ?? "/"} HTTP/${request.httpVersion}`];
  const raw = request.rawHeaders;

  for (let index = 0; index < raw.length; index += 2) {
    const name = raw[index]!;
    lines.push(
      name.toLowerCase() === "host"
        ? `Host: ${route.host}:${route.port}`
        : `${name}: ${raw[index + 1]!}`,
    );
  }

  return `${lines.join("\r\n")}\r\n\r\n`;
}

/** A malformed request target must not throw inside the upgrade handler. */
function pathOf(request: IncomingMessage): string {
  try {
    return new URL(request.url ?? "/", "http://localhost").pathname;
  } catch {
    return "";
  }
}

function reject(socket: Duplex, status: number, reason: string): void {
  if (socket.destroyed) {
    return;
  }

  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}
