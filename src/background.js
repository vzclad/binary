// Proxies calls to the local ML server (content scripts can't call http://127.0.0.1 freely).
chrome.runtime.onMessage.addListener((msg, _s, reply) => {
  if (msg.type !== 'ml') return;
  fetch(msg.url + msg.path, { method: msg.body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: msg.body ? JSON.stringify(msg.body) : undefined })
    .then(r => r.json().then(j => reply({ ok: r.ok, data: j })))
    .catch(e => reply({ ok: false, error: String(e) }));
  return true;
});
