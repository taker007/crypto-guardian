'use strict';
/**
 * ENTRY-POINT HARNESS for the Crypto Guardian Snap.
 *
 * Loads the REAL built artifact (dist/bundle.js) — the exact bytes MetaMask
 * runs — under stubbed `snap` and `fetch` globals, drives the exported
 * handlers, and VALIDATES every snap_dialog payload with the same
 * JSXElementStruct that @metamask/snaps-rpc-methods uses in the wallet.
 *
 * The validation step is the point. Without it the harness will happily
 * "render" a payload MetaMask rejects with -32602, which is exactly how
 * v1.1.3/v1.1.4 shipped a customer path that shows the user nothing.
 *
 * No network, no worker threads, no shasum juggling: runs as a plain jest test.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSXElementStruct } = require('@metamask/snaps-sdk/jsx');
const { ComponentOrElementStruct } = require('@metamask/snaps-sdk');
const { validate } = require('@metamask/superstruct');

/**
 * The wallet runtime (snaps-rpc-methods >= 14) tolerates `undefined` in a
 * children array; the JSXElementStruct shipped with snaps-sdk 10.3.0 does not.
 * `undefined` -> `null` keeps the gate faithful to the runtime instead of
 * failing on `{cond && <X/>}` where `cond` is undefined. Verified against
 * @metamask/snaps-jest installSnap() on the same bundles.
 */
function normalise(node) {
  if (Array.isArray(node)) return node.map((n) => (n === undefined ? null : normalise(n)));
  if (node && typeof node === 'object' && node.props) {
    return { ...node, props: { ...node.props, ...(node.props.children !== undefined ? { children: normalise(node.props.children) } : {}) } };
  }
  return node === undefined ? null : node;
}

/** Flatten a Snaps JSX tree to the text a user would read. */
function text(node) {
  if (node === null || node === undefined || node === false || node === true) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(text).join('');
  // Legacy (deprecated) UI components: { type, value | children }
  if (node.props === undefined) {
    if (typeof node.value === 'string') return node.value + '\n';
    if (node.children !== undefined) return text(node.children);
    return '';
  }
  const p = node.props;
  const out = [];
  if (typeof p.label === 'string') out.push(`${p.label}: `);
  if (p.children !== undefined) out.push(text(p.children));
  if (typeof p.href === 'string') out.push(` <${p.href}>`);
  return out.join('');
}

/**
 * @param {string} bundlePath        path to dist/bundle.js
 * @param {Function} fetchStub       (url, init) => Promise<ResponseLike>
 * @param {boolean} [dialogResult]   what snap_dialog resolves to
 */
function loadSnap(bundlePath, fetchStub, dialogResult = true) {
  const src = fs.readFileSync(bundlePath, 'utf8');
  const dialogs = [];
  const rejected = [];

  const snapStub = {
    request: async (req) => {
      if (req.method !== 'snap_dialog') return null;
      const [err] = validate(normalise(req.params.content), JSXElementStruct);
      if (err) {
        // Reproduces the wallet's behaviour: the dialog never opens.
        rejected.push(err.message);
        const e = new Error(`Invalid params: ${err.message}`);
        e.code = -32602;
        throw e;
      }
      dialogs.push(req.params);
      return dialogResult;
    },
  };

  const sandbox = {
    module: { exports: {} },
    console,
    setTimeout, clearTimeout, setInterval, clearInterval,
    AbortController, TextEncoder, TextDecoder, URL, URLSearchParams,
    Date, Math, JSON,
    // Deliberately absent, exactly as under SES: process, require, Buffer.
    snap: snapStub,
    fetch: fetchStub,
  };
  sandbox.exports = sandbox.module.exports;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: path.resolve(bundlePath) });

  const api = sandbox.module.exports;

  /** Drive onRpcRequest and return {ok, text, error}. */
  async function rpc(method, params, origin = 'https://example.com') {
    try {
      await api.onRpcRequest({ origin, request: { jsonrpc: '2.0', id: 1, method, params } });
    } catch (err) {
      return { ok: false, error: `${err.name}: ${err.message}`, text: '' };
    }
    if (dialogs.length === 0) return { ok: false, error: 'no dialog was opened', text: '' };
    return { ok: true, error: null, text: text(dialogs[dialogs.length - 1].content) };
  }

  /** Drive onTransaction and validate the returned insight content. */
  async function transaction(transactionObj, chainId) {
    let res;
    try {
      res = await api.onTransaction({ transaction: transactionObj, chainId, transactionOrigin: null });
    } catch (err) {
      return { ok: false, error: `${err.name}: ${err.message}`, text: '' };
    }
    const [err] = validate(res && res.content, ComponentOrElementStruct);
    if (err) return { ok: false, error: `Invalid params: ${err.message}`, text: '' };
    return { ok: true, error: null, text: text(res.content), severity: res.severity };
  }

  return { api, dialogs, rejected, rpc, transaction, text };
}

/** Canned HTTP response for the snap's single POST. */
function httpStub(routes) {
  const calls = [];
  const fn = async (url, init) => {
    const body = init && init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, body, headers: init && init.headers });
    const route = typeof routes === 'function' ? routes(url, body) : routes;
    if (route.networkError) throw new TypeError('fetch failed');
    if (route.abort) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
    return {
      ok: route.status >= 200 && route.status < 300,
      status: route.status,
      headers: { get: (k) => (route.headers || {})[k] ?? null },
      json: async () => {
        if (route.unparseable) throw new SyntaxError('Unexpected token < in JSON');
        return route.body;
      },
    };
  };
  fn.calls = calls;
  return fn;
}

module.exports = { loadSnap, httpStub, text };
