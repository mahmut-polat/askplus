const main = document.querySelector('main');
const search = document.querySelector('input');
const project = document.querySelector('select');
const statusLine = document.querySelector('output');
const kinds = { question: 'Soru', approval: 'Onay', task: 'Görev', script: 'Komut' };
let items = [];
let previous;

function render() {
  const expanded = new Set([...main.querySelectorAll('details[open]')].map(row => row.id));
  const query = search.value.trim().toLocaleLowerCase('tr');
  const rows = items.filter(i => (!project.value || i.project === project.value) &&
    ('#' + i.number + ' ' + i.title).toLocaleLowerCase('tr').includes(query));
  document.querySelector('b').textContent = rows.length;
  main.replaceChildren();
  if (!rows.length) main.textContent = 'Kayıt bulunamadı.';
  for (const item of rows) {
    const row = document.createElement('details');
    row.id = String(item.number);
    row.open = expanded.has(row.id);
    const summary = document.createElement('summary');
    summary.textContent = '#' + row.id + '  ' + item.title;
    const meta = document.createElement('small');
    meta.textContent = [item.project, kinds[item.kind], item.urgent && 'Acil', item.laterAt && 'Sonra'].filter(Boolean).join(' · ');
    summary.append(meta);
    const text = document.createElement('p');
    text.textContent = [item.chat, new Date(item.createdAt).toLocaleString('tr-TR'), item.body].filter(Boolean).join('\n');
    row.append(summary, text);
    main.append(row);
  }
}

async function refresh() {
  try {
    const response = await fetch('/api/panel', { signal: AbortSignal.timeout(8000) });
    if (response.status === 401) {
      statusLine.textContent = 'Oturum kapandı. $askplus-panel ile tekrar aç.';
      return;
    }
    if (!response.ok) throw new Error();
    const raw = await response.text();
    if (previous !== raw) {
      items = JSON.parse(raw).items;
      const selected = project.value;
      project.replaceChildren(new Option('Tüm projeler', ''));
      for (const name of [...new Set(items.map(i => i.project))].sort()) project.add(new Option(name, name));
      project.value = selected;
      if (project.selectedIndex < 0) project.selectedIndex = 0;
      render();
      previous = raw;
    }
    statusLine.textContent = '● Canlı · ' + new Date().toLocaleTimeString('tr-TR');
  } catch {
    statusLine.textContent = 'Bağlantı kesildi · Yeniden deneniyor';
  } finally {
    setTimeout(refresh, 4000);
  }
}
search.oninput = project.onchange = render;
refresh();
