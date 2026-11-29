const $ = id => document.getElementById(id);
function show(s) {
  const on = s.enabled !== false, vis = s.panel !== false;
  $('st').textContent = on ? 'Engine: RUNNING' : 'Engine: STOPPED';
  $('power').textContent = on ? '■ Stop engine' : '▶ Start engine';
  $('power').className = on ? 'on' : 'off';
  $('panel').textContent = vis ? 'Hide panel' : 'Show panel';
}
function update(p) {
  chrome.storage.local.get(['settings'], r => {
    const s = Object.assign({}, r.settings, p);
    chrome.storage.local.set({ settings: s }, () => show(s));
  });
}
chrome.storage.local.get(['settings'], r => show(r.settings || {}));
$('power').onclick = () => chrome.storage.local.get(['settings'], r => update({ enabled: (r.settings || {}).enabled === false }));
$('panel').onclick = () => chrome.storage.local.get(['settings'], r => update({ panel: (r.settings || {}).panel === false }));

chrome.runtime.sendMessage({ type: 'ml', url: 'http://127.0.0.1:8765', path: '/health' }, r => {
  const ok = r && r.ok;
  $('srv').textContent = 'Server: ' + (ok ? 'CONNECTED' : 'OFFLINE (run.bat chalayein)');
  $('srv').style.color = ok ? '#16c172' : '#ff4d4d';
});
