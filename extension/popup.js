const $ = id => document.getElementById(id);
function show(s) {
  const on = s.enabled !== false, vis = s.panel !== false;
  $('st').textContent = on ? 'Engine: RUNNING' : 'Engine: STOPPED';
  $('power').textContent = on ? '■ Stop engine' : '▶ Start engine';
  $('power').className = on ? 'on' : 'off';
  $('panel').textContent = vis ? 'Hide panel' : 'Show panel';
}
function update(p) { chrome.storage.local.get(['ib_settings'], r => { const s = Object.assign({}, r.ib_settings, p); chrome.storage.local.set({ ib_settings: s }, () => show(s)); }); }
chrome.storage.local.get(['ib_settings'], r => show(r.ib_settings || {}));
$('power').onclick = () => chrome.storage.local.get(['ib_settings'], r => update({ enabled: (r.ib_settings || {}).enabled === false }));
$('panel').onclick = () => chrome.storage.local.get(['ib_settings'], r => update({ panel: (r.ib_settings || {}).panel === false }));
