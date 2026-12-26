/**
 * Loaded before the API by start.cjs. Two rules for the microphone test:
 *  - the API answers this Mac only (main.ts listens on every address);
 *  - it can reach only this Mac and the three speech and AI services, so it can
 *    never contact a phone company, a bridge or another project's server.
 */
const net = require('net');
const ALLOWED = new Set(['api.openai.com', 'api.deepgram.com', 'api.spitch.app']);
const LOCAL = new Set(['localhost', '127.0.0.1', '::1']);

const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  if (typeof args[0] === 'number') {
    if (typeof args[1] === 'string') args[1] = '127.0.0.1';
    else args.splice(1, 0, '127.0.0.1');
  } else if (args[0] && typeof args[0] === 'object' && args[0].port !== undefined) args[0] = { ...args[0], host: '127.0.0.1' };
  return listen.apply(this, args);
};

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  // net.connect passes its arguments already normalised, as one array.
  const list = Array.isArray(args[0]) ? args[0] : args;
  const o = list[0];
  const isPath = (o && typeof o === 'object' && o.path && o.port === undefined) || (typeof o === 'string' && !/^\d+$/.test(o));
  const host = String((o && typeof o === 'object' ? o.host : typeof list[1] === 'string' ? list[1] : '') || 'localhost').toLowerCase();
  if (isPath || LOCAL.has(host) || ALLOWED.has(host)) return connect.apply(this, args);
  console.warn(`mic_test_blocked ${host}`);
  process.nextTick(() => this.destroy(new Error(`The microphone test may not connect to ${host}`)));
  return this;
};
