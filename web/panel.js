'use strict';
const get = selector => document.querySelector(selector);
const main = get('main'), search = get('input'), sort = get('select'), statusLine = get('output');
const tabs = { waiting: 'Bekleyen', done: 'Tamamlanan', links: 'Bağlantılar', files: 'Dosyalar' };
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
  if (item.chat) info.append(el('div', item.chat, 'meta'));
  summary.append(mark, info);
  const details = el('div', null, 'details');
  for (const value of [item.body, item.outcome, item.path]) if (value) details.append(el('p', value));
  if (/^https?:\/\//i.test(item.url || '')) {
    const a = el('a', item.url);
    a.href = item.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    if (embedded) a.onclick = event => { event.preventDefault(); send('ui/open-link', { url: item.url }, ++seq); };
    details.append(a);
  }
  if (!details.childElementCount) details.append(el('p', new Date(item.createdAt).toLocaleString('tr-TR')));
  node.append(summary, details);
  return node;
}
function render() {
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
  timer = setTimeout(refresh, 4000);
}
function receive(data) {
  if (data?.tab !== tab) return;
  const raw = JSON.stringify(data);
  if (previous !== raw) {
    ({ here, items, counts } = data);
    filters();
    render();
    previous = raw;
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
    } else if (msg.method === 'ui/notifications/tool-result' || msg.id === requestId && msg.id > 1) {
      const data = (msg.params ?? msg.result)?._meta?.panel;
      if (data) receive(data);
      else failed();
    }
  });
  send('ui/initialize', {protocolVersion:'2026-01-26', appInfo:{name:'askplus',version:'0.4.0'}, appCapabilities:{}}, 1);
} else refresh();
