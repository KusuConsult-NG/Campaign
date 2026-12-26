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

/**
 * A home router that answers only some address lookups stopped a real test
 * (Deepgram "did not connect within 5 s"). For the three services, a lookup that
 * fails or takes over a second is asked of public DNS servers instead, and the
 * last good answer is kept. Certificates are still checked as always.
 */
const dns = require('dns');
const systemLookup = dns.lookup;
const publicDns = new dns.Resolver({ timeout: 1500, tries: 2 });
publicDns.setServers(['1.1.1.1', '8.8.8.8']);
const known = new Map();
dns.lookup = function (hostname, options, callback) {
  if (typeof options === 'function') { callback = options; options = {}; }
  if (typeof options === 'number') options = { family: options };
  const host = String(hostname).toLowerCase();
  if (!ALLOWED.has(host)) return systemLookup.call(dns, hostname, options, callback);
  let answered = false;
  const answer = (addresses) => {
    if (answered) return;
    answered = true;
    clearTimeout(slow);
    known.set(host, addresses);
    if (options?.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  };
  let asked = false;
  const askPublic = () => {
    if (asked || answered) return;
    asked = true;
    publicDns.resolve4(host, (err, list) => {
      if (answered) return;
      if (!err && list.length) return answer(list.map((address) => ({ address, family: 4 })));
      if (known.has(host)) return answer(known.get(host));
      answered = true;
      callback(Object.assign(new Error(`This Mac could not find the address of ${host}`), { code: 'ENOTFOUND', hostname }));
    });
  };
  const slow = setTimeout(askPublic, 1000);
  systemLookup.call(dns, hostname, { all: true, family: 4 }, (err, addresses) => {
    if (!err && addresses.length) return answer(addresses);
    clearTimeout(slow);
    askPublic();
  });
};
