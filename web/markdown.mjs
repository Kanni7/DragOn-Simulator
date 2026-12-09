// A small Markdown renderer for project READMEs. Builds DOM nodes with
// textContent only (no innerHTML), so file contents can't inject markup.
// Supports headings, paragraphs, lists, tables, code blocks, inline code,
// bold, italics and http(s) links. Images are skipped.

function inline(text) {
  const out = document.createDocumentFragment();
  const pattern = /(`[^`]+`)|(!\[[^\]]*\]\([^)]*\))|(\[[^\]]+\]\([^)\s]+\))|(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) out.append(text.slice(last, match.index));
    const [token] = match;
    if (match[1]) {
      out.append(Object.assign(document.createElement('code'), { textContent: token.slice(1, -1) }));
    } else if (match[2]) {
      // image: not shown
    } else if (match[3]) {
      const [, label, url] = token.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      if (/^https?:\/\//.test(url)) {
        const a = Object.assign(document.createElement('a'), { href: url, target: '_blank', rel: 'noopener noreferrer' });
        a.append(inline(label));
        out.append(a);
      } else {
        out.append(inline(label));
      }
    } else if (match[4]) {
      const b = document.createElement('strong');
      b.append(inline(token.slice(2, -2)));
      out.append(b);
    } else {
      const i = document.createElement('em');
      i.append(inline(token.slice(1, -1)));
      out.append(i);
    }
    last = match.index + token.length;
  }
  if (last < text.length) out.append(text.slice(last));
  return out;
}

const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

export function renderMarkdown(source) {
  const out = document.createDocumentFragment();
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    if (line.startsWith('```')) {
      const code = [];
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) code.push(lines[i]);
      i++;
      const pre = document.createElement('pre');
      pre.append(Object.assign(document.createElement('code'), { textContent: code.join('\n') }));
      out.append(pre);
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const h = document.createElement(`h${Math.min(6, heading[1].length + 1)}`);
      h.append(inline(heading[2]));
      out.append(h);
      i++;
      continue;
    }

    if (line.trim().startsWith('|')) {
      const rows = [];
      for (; i < lines.length && lines[i].trim().startsWith('|'); i++) rows.push(lines[i]);
      const table = document.createElement('table');
      rows.filter((r) => !/^\s*\|?\s*:?-{2,}/.test(r)).forEach((row, n) => {
        const tr = document.createElement('tr');
        for (const cell of cells(row)) {
          const td = document.createElement(n === 0 ? 'th' : 'td');
          td.append(inline(cell));
          tr.append(td);
        }
        table.append(tr);
      });
      out.append(table);
      continue;
    }

    const bullet = /^\s*(?:[-*]|\d+\.)\s+/;
    if (bullet.test(line)) {
      const list = document.createElement(/^\s*\d+\./.test(line) ? 'ol' : 'ul');
      for (; i < lines.length && bullet.test(lines[i]); i++) {
        const li = document.createElement('li');
        li.append(inline(lines[i].replace(bullet, '')));
        list.append(li);
      }
      out.append(list);
      continue;
    }

    const para = [];
    for (; i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|\s*\||\s*(?:[-*]|\d+\.)\s)/.test(lines[i]); i++) para.push(lines[i].trim());
    const p = document.createElement('p');
    p.append(inline(para.join(' ')));
    out.append(p);
  }
  return out;
}
