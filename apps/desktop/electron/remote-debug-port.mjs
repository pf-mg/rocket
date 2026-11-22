import net from "node:net";

const DEVELOPMENT_PORTS = [9223, 9224, 9225, 9226, 9227];

function portIsFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen({ port, host: "127.0.0.1" }, () => server.close(() => resolve(true)));
  });
}

export async function resolveRemoteDebugPort({ packaged, requested = "", isFree = portIsFree }) {
  const value = String(requested ?? "").trim();
  const port = /^\d+$/.test(value) ? Number(value) : 0;
  if (port >= 1 && port <= 65535) return port;
  if (packaged) return 0;
  for (const candidate of DEVELOPMENT_PORTS) {
    if (await isFree(candidate)) return candidate;
  }
  return 0;
}
