(() => {
  const COLORS = { ok: '#1a7f37', note: '#9a6700', warn: '#cf222e' };
  const ICON = { ok: '✓', note: '!', warn: '✕' };

  // GitHub, npm and PyPI navigate without reloading, so the card follows the URL.
  const targetFor = () => {
    if (location.hostname === 'github.com') {
      const m = /^\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(location.pathname);
      return m ? { kind: 'pr', owner: m[1], repo: m[2], number: Number(m[3]) } : null;
    }
    if (location.hostname === 'www.npmjs.com' && location.pathname.startsWith('/package/')) {
      const parts = location.pathname.slice('/package/'.length).split('/').filter(Boolean);
      const name = parts[0]?.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
      return name ? { kind: 'package', ecosystem: 'npm', name: decodeURIComponent(name) } : null;
    }
    if (location.hostname === 'pypi.org' && location.pathname.startsWith('/project/')) {
      const name = location.pathname.split('/')[2];
      return name ? { kind: 'package', ecosystem: 'PyPI', name: decodeURIComponent(name) } : null;
    }
    return null;
  };

  const render = (target) => {
    const host = document.createElement('div');
    host.id = 'vouch-card';
    host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;';
    const root = host.attachShadow({ mode: 'closed' });
    const box = document.createElement('div');
    box.style.cssText =
      'font:13px/1.45 system-ui,sans-serif;background:#fff;color:#1f2328;border:1px solid #d0d7de;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.18);width:320px;padding:12px 14px;';
    root.append(box);
    document.documentElement.append(host);

    const line = (level, text) => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:8px;margin:4px 0;';
      const mark = document.createElement('span');
      mark.textContent = ICON[level];
      mark.style.cssText = `color:${COLORS[level]};font-weight:700;width:12px;flex:none;`;
      const body = document.createElement('span');
      body.textContent = text; // textContent only: page and registry text is never parsed as HTML
      row.append(mark, body);
      return row;
    };

    const head = document.createElement('div');
    head.style.cssText = 'display:flex;justify-content:space-between;font-weight:600;margin-bottom:6px;';
    const title = document.createElement('span');
    title.textContent = 'Vouch';
    const close = document.createElement('button');
    close.textContent = '×';
    close.style.cssText = 'border:0;background:none;cursor:pointer;font-size:16px;line-height:1;';
    close.onclick = () => host.remove();
    head.append(title, close);
    box.append(head);

    const status = document.createElement('div');
    status.textContent = 'Checking…';
    box.append(status);

    chrome.runtime.sendMessage(target, (res) => {
      status.remove();
      if (!res || res.error) {
        box.append(line('note', `Could not check: ${res?.error ?? 'no response'}`));
        return;
      }
      if (target.kind === 'package') {
        res.signals.forEach((s) => box.append(line(s.level, s.text)));
        return;
      }
      if (res.installed) {
        const ok = res.verdict.conclusion === 'success';
        box.append(line(ok ? 'ok' : 'warn', `${res.verdict.title || res.verdict.conclusion}`));
        return;
      }
      if (res.note) {
        box.append(line('note', res.note));
        return;
      }
      box.append(line('note', 'Vouch is not installed on this repository.'));
      if (res.findings.length === 0) {
        box.append(line('ok', 'No hallucinated or malicious dependencies added to package.json.'));
      }
      res.findings.forEach((f) => box.append(line('warn', f)));
    });
  };

  let shown = '';
  const sync = () => {
    const target = targetFor();
    // Keyed by subject, not URL: the tabs of one PR keep the same card (and its API calls).
    const key = target ? JSON.stringify(target) : '';
    if (key === shown) {
      return;
    }
    shown = key;
    document.getElementById('vouch-card')?.remove();
    if (target) {
      render(target);
    }
  };
  sync();
  setInterval(sync, 1000);
})();
