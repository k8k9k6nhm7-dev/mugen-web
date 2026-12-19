// MUGEN-style INI parser: keeps section order and repeated section names (needed for CNS states).
export function stripComment(line) {
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') q = !q;
    else if (c === ';' && !q) return line.slice(0, i);
  }
  return line;
}
export function parseIni(text) {
  const sections = [];
  let cur = { name: '', lines: [] };
  sections.push(cur);
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = stripComment(raw).trim();
    if (!line) continue;
    if (line[0] === '[') {
      const e = line.indexOf(']');
      cur = { name: line.slice(1, e < 0 ? undefined : e).trim(), lines: [] };
      sections.push(cur);
      continue;
    }
    const eq = line.indexOf('=');
    if (eq < 0) { cur.lines.push({ key: null, raw: line, value: line }); continue; }
    cur.lines.push({ key: line.slice(0, eq).trim().toLowerCase(), value: line.slice(eq + 1).trim(), raw: line });
  }
  return sections;
}
// First matching value in a named section (case-insensitive), with quotes removed.
export function iniGet(sections, section, key) {
  const s = sections.find(x => x.name.toLowerCase() === section.toLowerCase());
  const l = s && s.lines.find(x => x.key === key.toLowerCase());
  return l ? l.value.replace(/^"(.*)"$/, '$1') : undefined;
}
