'use strict';
const get = selector => document.querySelector(selector);
const main = get('main'), search = get('input'), sort = get('select'), statusLine = get('output');
const tabs = { waiting: 'Bekleyen', later: 'Sonra', done: 'Tamamlanan', links: 'Bağlantılar', files: 'Dosyalar' };
const kinds = { task: 'Görev', approval: 'Onay', question: 'Soru', script: 'Komut', link: 'Bağlantı', file: 'Dosya' };
const icons = {
  task: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21a8 8 0 0 1 16 0',
  question: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9 9a3 3 0 1 1 5 2l-2 2v1M12 17h.01',
  approval: 'M12 2 3 6v6q0 6 9 10 9-4 9-10V6ZM8 12l3 3 5-6',
  script: 'M4 5l7 7-7 7M12 19h8',
  file: 'M5 2h9l5 5v15H5ZM14 2v6h5M9 13h6M9 17h4',
  link: 'M10 14l4-4M9 8l3-3a5 5 0 0 1 7 7l-3 3M15 16l-3 3a5 5 0 0 1-7-7l3-3',
  refresh: 'M20 4v6h-6M20 10a8 8 0 1 0 0 5',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', icons[name] || icons.task);
  svg.append(path);
  return svg;
}
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
const embedded = window.parent !== window;
let here = new URLSearchParams(location.search).get('project') || '';
let tab = 'waiting', filter = '', items = [], counts = {}, previous, timer, requestId = 1;
const time = new Intl.DateTimeFormat('tr', { hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat('tr', { day: 'numeric', month: 'long', year: 'numeric' });
function chip(title, count, selected, click) {
  const button = el('button', title);
  button.append(el('span', count ?? '…'));
  button.setAttribute('aria-pressed', String(selected));
  button.onclick = click;
  return button;
}
function filters() {
  get('nav').replaceChildren(...Object.keys(tabs).map(key => chip(tabs[key], counts[key], tab === key, () => {
    if (tab === key) return;
    tab = key;
    watched = null;
    filter = search.value = '';
    previous = null;
    items = [];
    filters();
    main.textContent = 'Yükleniyor…';
    refresh();
  })));
  const projects = new Map();
  for (const i of items) projects.set(i.project, (projects.get(i.project) || 0) + 1);
  if (!projects.has(filter)) filter = '';
  const choose = name => { filter = name; filters(); render(); };
  const names = [...projects.keys()].sort((a,b) => first(a,b) || a.localeCompare(b, 'tr'));
  get('.projects').replaceChildren(chip('Tümü', items.length, !filter, () => choose('')), ...names.map(name => {
    const node = chip(name, projects.get(name), filter === name, () => choose(name));
    if (name === here) node.className = 'here';
    return node;
  }));
}
const first = (a,b) => Number(b === here) - Number(a === here);
function compare(a,b) {
  const newest = b.createdAt.localeCompare(a.createdAt);
  if (sort.value === 'oldest') return -newest;
  if (sort.value === 'urgent') return Number(!!b.urgent) - Number(!!a.urgent) || newest;
  if (sort.value === 'project') return a.project.localeCompare(b.project, 'tr') || newest;
  return newest;
}
let interactive = false, binding, pending, watched, noticeTimer;
const drafts = new Map();
const notice = el('div', '', 'notice');
notice.setAttribute('role', 'status');
document.body.append(notice);
function notify(message) {
  clearTimeout(noticeTimer);
  notice.textContent = message;
  noticeTimer = setTimeout(() => { notice.textContent = ''; }, 5000);
}
function finish(result) {
  if (!pending) return;
  const {item, action, timeout} = pending;
  clearTimeout(timeout);
  pending = null;
  main.removeAttribute('inert');
  if (result?.ok) {
    if (action === 'run') {
      watched = item.id;
      if (tab === 'later') {
        tab = 'waiting';
        filter = search.value = '';
        previous = null;
      }
    }
    if (['answer','dismiss','close'].includes(action)) drafts.delete(item.id);
    notify(({answer:'Yanıt gönderildi',run:'Komut başlatıldı',stop:'Durdurma istendi',reopen:'Tekrar açıldı'})[action] || 'İşlem tamamlandı');
  } else notify(result?.status === 409 ? 'Kayıt başka bir yerde değişti. Liste yenileniyor.' :
    result ? 'İşlem yapılamadı. Kaydı kontrol et.' : 'Sonuç alınamadı. Tekrar denemeden önce durumu kontrol et.');
  refresh();
}
async function act(item, action, fields) {
  if (pending || !interactive) return;
  const id = ++seq;
  const args = {id:item.id, action, revision:action === 'stop' ? item.run.startedAt : item.revision, ...fields};
  if (item.status) args.status = item.status;
  pending = {id,item,action,timeout:setTimeout(() => finish(null), 20000)};
  main.setAttribute('inert','');
  if (embedded) {
    send('tools/call',{name:'askplus_panel_action',arguments:{...args,binding}},id);
    return;
  }
  const file = action === 'file' || action === 'reveal';
  const route = (file ? 'links/' : 'items/') + item.id + '/' + (action === 'file' ? 'open' : action);
  try {
    const response = await fetch('/api/' + route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(args)});
    if (pending?.id === id) finish(response);
  } catch { if (pending?.id === id) finish(null); }
}
function controls(item, details) {
  const running = item.run?.state === 'running';
  if (item.script) {
    const command = item.script.command.map(arg => /^[\w./:@+-]+$/.test(arg) ? arg : JSON.stringify(arg)).join(' ');
    details.append(el('small',item.script.cwd), el('pre',command));
    if (item.run) {
      const run = item.run;
      details.append(el('b',running ? 'Çalışıyor…' : 'Çıkış · ' + (run.exitCode ?? run.signal ?? 'Hata')));
      const output = el('pre', [run.output,run.error].filter(Boolean).join('\n') || '…');
      details.append(output);
      if (running) requestAnimationFrame(() => { output.scrollTop = output.scrollHeight; });
    }
  }
  if (!interactive) {
    if (!embedded) details.append(el('p','İşlem yapmak için Codex yan panelinde ask++ eklentisini aç.'));
    return;
  }
  const bar = el('div',null,'actions');
  function button(title, action, css, fields) {
    const btn = el('button',title,css);
    btn.onclick = event => {
      if (!event.isTrusted) return;
      const body = fields?.() ?? {};
      if (action === 'answer' && body.decision === 'comment' && !body.comment) return note.focus();
      act(item,action,body);
    };
    bar.append(btn);
  }
  const note = el('textarea');
  const copy = el('button','Metni kopyala');
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText([item.title,item.body].filter(Boolean).join('\n\n')); notify('Kopyalandı'); }
    catch { notify('Metni seçip kopyalayabilirsin.'); }
  };
  if (item.kind === 'file') {
    button('Dosyayı aç','file','primary');
    button('Klasörde göster','reveal');
  } else if (running) button('Durdur','stop','danger');
  else if (item.status === 'open') {
    const draft = drafts.get(item.id) || {text:'', choices:[]};
    const selected = () => [...details.querySelectorAll('input:checked')].map(o => o.value);
    const save = () => drafts.set(item.id,{text:note.value,choices:selected()});
    for (const opt of item.options || []) {
      const label = el('label');
      const input = el('input');
      input.type = item.multi ? 'checkbox' : 'radio';
      input.name = item.id;
      input.value = opt.id;
      input.checked = draft.choices.includes(opt.id);
      input.onchange = save;
      const text = el('span',opt.label + (opt.recommended ? ' · Önerilen' : ''));
      if (opt.description) text.append(el('small',opt.description));
      label.append(input,text);
      details.append(label);
    }
    note.placeholder = item.kind === 'question' ? 'Yanıtını yaz…' : 'İsteğe bağlı not…';
    note.setAttribute('aria-label',note.placeholder);
    note.value = draft.text;
    note.oninput = save;
    details.append(note);
    const answer = (label,decision,css) => button(label,'answer',css,() => ({decision,comment:note.value.trim()}));
    if (item.kind === 'approval') {
      answer(item.yes || 'Onayla','approved','primary');
      answer(item.no || 'Reddet','rejected','danger');
    } else if (item.kind === 'task') {
      answer('Tamamladım','done','primary');
      answer('Takıldım','blocked');
    } else if (item.kind === 'script') {
      button('Çalıştır','run','primary');
      answer('Reddet','rejected','danger');
    }
    button(item.kind === 'question' ? 'Yanıtla' : 'Not gönder','answer',item.kind === 'question' ? 'primary' : '',() => ({
      decision:selected().length ? 'option' : 'comment',choices:selected(),comment:note.value.trim()
    }));
    button(tab === 'later' ? 'Bekleyenlere al' : 'Sonraya bırak','later','',() => ({later:tab !== 'later'}));
    button('Kapat','dismiss');
  } else if (item.status) {
    if (item.status === 'answered') {
      if (item.rerunnable) button('Tekrar çalıştır','run','primary');
      button('Tamamla','close');
    }
    button('Yeniden aç','reopen');
  }
  if (item.hasChat) button('Sohbeti aç','chat');
  for (const path of item.paths || []) button(path,'open','',() => ({path}));
  bar.append(copy);
  details.append(bar);
}

function row(item, expanded) {
  const node = el('details');
  node.id = String(item.number ?? item.id);
  node.open = expanded.has(node.id);
  const summary = el('summary');
  const mark = el('span', null, 'icon ' + item.kind);
  mark.append(icon(item.kind));
  const info = el('div');
  info.append(el('div', item.title, 'title'));
  const meta = el('div', null, 'meta');
  if (item.number) meta.append(el('span', '#' + item.number));
  meta.append(el('span', item.project, 'badge'), el('span', kinds[item.kind]), el('span', time.format(new Date(item.createdAt))));
  if (item.urgent) meta.append(el('b', 'Acil'));
  info.append(meta);
  if (item.run?.state === 'running') meta.append(el('b','Çalışıyor'));
  summary.append(mark, info);
  const details = el('div', null, 'details');
  for (const value of [item.chat, item.body, item.followUp, item.outcome, item.path]) if (value) details.append(el('p', value));
  if (/^https?:\/\//i.test(item.url || '')) {
    const a = el('a', item.url);
    a.href = item.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    if (embedded) a.onclick = event => { event.preventDefault(); send('ui/open-link', { url: item.url }, ++seq); };
    details.append(a);
  }
  if (!details.childElementCount) details.append(el('p', new Date(item.createdAt).toLocaleString('tr-TR')));
  const fill = () => {
    if (!node.open || details.dataset.ready) return;
    details.dataset.ready = '1';
    controls(item, details);
  };
  node.ontoggle = fill;
  fill();
  node.append(summary, details);
  return node;
}
function render() {
  const focus = main.contains(document.activeElement) ? document.activeElement : null;
  const active = focus?.closest('details')?.id;
  const expanded = new Set([...main.querySelectorAll('details[open]')].map(node => node.id));
  const query = search.value.trim().toLocaleLowerCase('tr');
  const byNumber = /^#?\d+$/.test(query);
  const groups = new Map();
  for (const i of [...items].sort(compare)) {
    if (filter && filter !== i.project) continue;
    if (byNumber ? String(i.number) !== query.replace('#','') :
      ![i.title,i.body,i.chat,i.project,i.url,i.path,i.outcome].some(v => v?.toLocaleLowerCase('tr').includes(query))) continue;
    if (!groups.has(i.project)) groups.set(i.project, []);
    groups.get(i.project).push(i);
  }
  const fragment = document.createDocumentFragment();
  for (const name of [...groups.keys()].sort(first)) {
    const rows = groups.get(name);
    const heading = el('h2', name);
    heading.append(el('span', rows.length));
    if (name === here) heading.append(el('small', 'Bu proje', 'current'));
    fragment.append(heading);
    const days = new Map();
    for (const item of rows) {
      const label = day.format(new Date(item.createdAt));
      if (!days.has(label)) days.set(label, []);
      days.get(label).push(item);
    }
    for (const [label, entries] of days) {
      fragment.append(el('h3', label === day.format(new Date()) ? 'Bugün' : label));
      for (const item of entries) fragment.append(row(item, expanded));
    }
  }
  if (!groups.size) fragment.append(el('p', 'Kayıt bulunamadı.', 'empty'));
  main.replaceChildren(fragment);
  if (active && focus.tagName === 'TEXTAREA') {
    const next = document.getElementById(active)?.querySelector('textarea');
    next?.focus({preventScroll:true});
    next?.setSelectionRange(focus.selectionStart,focus.selectionEnd);
  }
}
search.oninput = sort.onchange = render;
get('form').onsubmit = event => {
  event.preventDefault();
  const found = main.querySelector('details');
  if (found) { found.open = true; found.scrollIntoView({ block: 'center' }); }
};
get('#refresh').append(icon('refresh'));
get('#refresh').onclick = () => refresh();
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(refresh, items.some(i => i.run?.state === 'running') ? 1000 : 4000);
}
function receive(data) {
  if (data?.tab !== tab) return;
  const raw = JSON.stringify(data);
  if (previous !== raw) {
    ({ here, items, counts, binding, interactive } = data);
    if (watched && tab === 'waiting' && !items.some(i => i.id === watched)) {
      tab = 'done';
      filter = search.value = '';
      refresh();
      return;
    }
    filters();
    render();
    previous = raw;
    const finished = items.find(i => i.id === watched && i.run);
    if (finished && (!document.activeElement?.matches('textarea') || finished.run.state === 'finished')) {
      const card = document.getElementById(String(finished.number));
      if (card && !card.open) { card.open = true; card.scrollIntoView({block:'center'}); }
      if (finished.run.state === 'finished') watched = null;
    }
  }
  statusLine.textContent = 'Canlı · ' + time.format(new Date());
  schedule();
}
function failed() {
  statusLine.textContent = 'Yeniden bağlanıyor';
  schedule();
}
let seq = 1;
function send(method, params, id) {
  parent.postMessage({jsonrpc:'2.0', method, params, id}, '*');
}
async function refresh() {
  clearTimeout(timer);
  const id = requestId = ++seq;
  if (embedded) {
    send('tools/call', {name:'askplus_panel_data', arguments:{ tab, project:here }}, id);
    timer = setTimeout(failed, 10000);
    return;
  }
  try {
    const res = await fetch('/api/panel?' + new URLSearchParams({tab,project:here}), {signal:AbortSignal.timeout(8000)});
    if (id !== requestId) return;
    if (res.status === 401) { statusLine.textContent = 'Oturum kapandı'; return; }
    if (!res.ok) throw new Error();
    const data = await res.json();
    if (id === requestId) receive(data);
  } catch { if (id === requestId) failed(); }
}
filters();
if (embedded) {
  window.addEventListener('message', event => {
    if (event.source !== parent || event.data?.jsonrpc !== '2.0') return;
    const msg = event.data;
    if (msg.id === 1 && msg.result) {
      send('ui/notifications/initialized', {});
      if (msg.result.hostContext?.theme) document.documentElement.style.colorScheme = msg.result.hostContext.theme;
      if (typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(() => send('ui/notifications/size-changed', { height: Math.min(760, document.body.offsetHeight) })).observe(document.body);
      }
      timer = setTimeout(refresh, 1500);
    } else if (msg.method === 'ui/notifications/host-context-changed' && msg.params?.theme) {
      document.documentElement.style.colorScheme = msg.params.theme;
    } else if (pending && msg.id === pending.id) {
      finish(msg.result?._meta?.actionResult);
    } else if (msg.method === 'ui/notifications/tool-result') {
      if (!binding) {
        if (msg.params?._meta?.panel) receive(msg.params._meta.panel);
        refresh();
      }
    } else if (msg.id === requestId && msg.id > 1) {
      const data = (msg.params ?? msg.result)?._meta?.panel;
      if (data) receive(data);
      else failed();
    }
  });
  send('ui/initialize', {protocolVersion:'2026-01-26', appInfo:{name:'askplus',version:'0.5.0'}, appCapabilities:{}}, 1);
} else refresh();
