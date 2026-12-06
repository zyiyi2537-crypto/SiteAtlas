// Allowlist forward proxy for the candidate build sandbox (COD-006 fix #11,
// user decision 2026-12-06, option A).
//
// The Payload website template loads Inter and Roboto Mono via
// next/font/google, so `next build` must fetch CSS and font files from
// fonts.googleapis.com and fonts.gstatic.com. The build sandbox otherwise
// has no network. This proxy is the ONLY egress path during the
// website-build step: DockerSandboxRunner starts it as a sidecar container
// on an internal Docker network shared with the build container, and the
// proxy is the only container also attached to the default bridge. It
// accepts CONNECT tunnels to exactly the two font hosts on port 443 and
// refuses everything else (other hosts, other ports, plain-HTTP
// forwarding). The allowlist is a code constant: the production entry point
// below takes no environment or argument override.
import http from "node:http";
import net from "node:net";
import { pathToFileURL } from "node:url";

export const FONT_EGRESS_HOSTS = Object.freeze(["fonts.googleapis.com", "fonts.gstatic.com"]);
export const FONT_PROXY_PORT = 8080;
export const FONT_PROXY_PATH = "/opt/sitepilot/font-proxy.mjs";

function defaultDial(host, port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, host);
    socket.once("connect", () => resolve(socket));
    socket.once("error", reject);
  });
}

export function createFontProxy({ allowlist = FONT_EGRESS_HOSTS, dial = defaultDial } = {}) {
  const allowed = new Set(allowlist);
  const server = http.createServer((request, response) => {
    response.writeHead(403, { "content-type": "text/plain" });
    response.end("font proxy: only CONNECT tunnels to the font allowlist are permitted\n");
  });
  server.on("connect", async (request, clientSocket, head) => {
    const match = /^([a-z0-9.-]+):(\d{1,5})$/i.exec(String(request.url || ""));
    const host = match?.[1]?.toLowerCase();
    const port = match ? Number(match[2]) : NaN;
    if (!host || !allowed.has(host) || port !== 443) {
      clientSocket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      clientSocket.destroy();
      return;
    }
    let upstream;
    try {
      upstream = await dial(host, port);
    } catch {
      clientSocket.write("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
      clientSocket.destroy();
      return;
    }
    clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head?.length) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
    const close = () => { upstream.destroy(); clientSocket.destroy(); };
    upstream.on("error", close);
    clientSocket.on("error", close);
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createFontProxy();
  server.listen(FONT_PROXY_PORT, "0.0.0.0", () => {
    console.log(`font proxy listening on ${FONT_PROXY_PORT}; allowlist: ${FONT_EGRESS_HOSTS.join(", ")}`);
  });
}
