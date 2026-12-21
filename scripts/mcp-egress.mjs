// Preloaded only in the isolated MCP test server, including Next worker processes.
import net from "node:net";
import { appendFileSync } from "node:fs";
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = net._normalizeArgs(args)[0];
  if (!options.path && options.host && !["localhost", "::1", "127.0.0.1"].includes(options.host)) {
    appendFileSync(
      process.env.MCP_EGRESS_MARKER,
      options.host === "registry.npmjs.org" ? "registry\n" : "blocked\n",
    );
    throw new Error("Non-loopback network disabled for MCP tests");
  }
  return connect.apply(this, args);
};
