// Runs in the PAGE context (world: MAIN). Hooks WebSocket so we can read the
// price ticks / candle history that the trading platform already receives.
// Nothing is sent anywhere; messages are only forwarded to our content script.
(function () {
  if (window.__binaryBotHooked) return;
  window.__binaryBotHooked = true;
  const NativeWS = window.WebSocket;
  const dec = new TextDecoder();

  function forward(data, dir) {
    try {
      if (typeof data === 'string') return post(data, dir);
      if (data instanceof ArrayBuffer) return post(dec.decode(data), dir);
      if (data instanceof Blob) return data.arrayBuffer().then(b => post(dec.decode(b), dir));
    } catch (e) { /* ignore */ }
  }
  function post(text, dir) {
    if (!text || text.length < 2) return;
    window.postMessage({ __binaryBot: 'ws', dir, text: text.length > 2e6 ? text.slice(0, 2e6) : text }, '*');
  }

  function HookedWS(url, protocols) {
    const ws = protocols === undefined ? new NativeWS(url) : new NativeWS(url, protocols);
    ws.addEventListener('message', ev => forward(ev.data, 'in'));
    const send = ws.send;
    ws.send = function (d) { forward(d, 'out'); return send.call(this, d); };
    window.__binaryBotSockets = (window.__binaryBotSockets || []).concat(ws);
    return ws;
  }
  HookedWS.prototype = NativeWS.prototype;
  Object.assign(HookedWS, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
  window.WebSocket = HookedWS;
})();
