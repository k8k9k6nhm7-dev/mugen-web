// MUGEN trigger-expression compiler: text -> closure f(player) -> number | string | Set.
const AXIS = new Set(['pos', 'vel', 'p2dist', 'p1dist', 'p2bodydist', 'p1bodydist', 'parentdist', 'rootdist', 'screenpos', 'camerapos', 'enemydist']);
const REDIR = new Set(['parent', 'root', 'enemy', 'enemynear', 'p2', 'p3', 'p4', 'target', 'partner', 'helper', 'playerid', 'p1']);
const RAWARG = (n) => (n.startsWith('const') && !/^const\d/.test(n)) ||   // Const720p(expr) takes a number, not a constant's name
   n === 'gethitvar' || n === 'map' || n === 'stagevar' || n === 'animelemtime_raw';
const FLOAT_TRIG = new Set(['pi', 'e', 'const240p', 'const480p', 'const720p', 'pos x', 'pos y', 'vel x', 'vel y', 'p2dist x', 'p2dist y', 'p2bodydist x', 'p2bodydist y', 'p1dist x', 'p1dist y', 'screenpos x', 'screenpos y', 'camerapos x', 'camerapos y', 'fvar', 'sysfvar', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'exp', 'ln', 'log', 'enemydist x', 'enemydist y', 'parentdist x', 'parentdist y', 'rootdist x', 'rootdist y']);
const STR_CONST = /^([scalihun]|single|simul|turns|tag)$/i;

function tokenize(s) {
  const t = []; let i = 0;
  const ops = ['**', '&&', '||', '^^', '!=', '<=', '>=', ':=', '=', '<', '>', '+', '-', '*', '/', '%', '&', '|', '^', '!', '~', '(', ')', '[', ']', ','];
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    let m;
    if ((m = /^(\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(i)))) { t.push({ k: 'num', v: parseFloat(m[0]), f: /[.eE]/.test(m[0]) }); i += m[0].length; continue; }
    if ((m = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(s.slice(i)))) { t.push({ k: 'id', v: m[0] }); i += m[0].length; continue; }
    if (c === '"') { const e = s.indexOf('"', i + 1); t.push({ k: 'str', v: s.slice(i + 1, e < 0 ? s.length : e) }); i = (e < 0 ? s.length : e + 1); continue; }
    const op = ops.find(o => s.startsWith(o, i));
    if (!op) throw new Error('Bad character "' + c + '" in expression: ' + s);
    t.push({ k: 'op', v: op }); i += op.length;
  }
  return t;
}

class Parser {
  constructor(src) { this.src = src; this.t = tokenize(src); this.i = 0; this.inArgs = 0; }
  peek(o = 0) { return this.t[this.i + o]; }
  isOp(v, o = 0) { const x = this.peek(o); return x && x.k === 'op' && x.v === v; }
  eat(v) { if (this.isOp(v)) { this.i++; return true; } return false; }
  need(v) { if (!this.eat(v)) throw new Error('Expected "' + v + '" in: ' + this.src); }
  parse() { const n = this.bin(0); if (this.i < this.t.length) throw new Error('Unexpected token in: ' + this.src); return n; }
  bin(lv) {
    const LV = [['||'], ['^^'], ['&&'], ['|'], ['^'], ['&'], ['=', '!='], ['<', '<=', '>', '>='], ['+', '-'], ['*', '/', '%'], ['**']];
    if (lv >= LV.length) return this.unary();
    let l = this.bin(lv + 1);
    if (lv === 0 && this.isOp(':=') && l.t === 'id' && /^(var|fvar|sysvar|sysfvar)$/.test(l.name)) { this.i++; return { t: 'assign', kind: l.name, idx: l.args[0], e: this.bin(0) }; }
    for (;;) {
      const x = this.peek();
      if (!(x && x.k === 'op' && LV[lv].includes(x.v))) return l;
      this.i++;
      if (lv === 6) l = this.eqRhs(l, x.v);
      else {
        const r = this.bin(lv + 1);
        l = { t: 'bin', op: x.v, a: l, b: r, float: !!(l.float || r.float) };
      }
    }
  }
  unary() {
    if (this.eat('!')) return { t: 'un', op: '!', a: this.unary() };
    if (this.eat('-')) { const a = this.unary(); return { t: 'un', op: '-', a, float: a.float }; }
    if (this.eat('~')) return { t: 'un', op: '~', a: this.unary() };
    if (this.eat('+')) return this.unary();
    return this.primary();
  }
  isInterval() {
    const x = this.peek();
    if (!(x && x.k === 'op' && (x.v === '[' || x.v === '('))) return false;
    if (x.v === '[') return true;
    { const y = this.peek(1); if (y && y.k === 'id' && REDIR.has(String(y.v).toLowerCase())) return false; }   // "(PlayerID(n), Facing)" is a redirect, not an interval
    let d = 0;
    for (let j = this.i; j < this.t.length; j++) {
      const y = this.t[j]; if (y.k !== 'op') continue;
      if (y.v === '(' || y.v === '[') d++;
      else if (y.v === ')' || y.v === ']') { d--; if (d === 0) return false; }
      else if (y.v === ',' && d === 1) return this.t[j + 0] && this.closeIsBracket(j);
    }
    return false;
  }
  closeIsBracket(j) { // an interval's top-level comma is followed by a value then ')' or ']' that ends the group
    let d = 1;
    for (let k = j + 1; k < this.t.length; k++) { const y = this.t[k]; if (y.k !== 'op') continue; if (y.v === '(' || y.v === '[') d++; else if (y.v === ')' || y.v === ']') { d--; if (d === 0) return true; } }
    return false;
  }
  eqRhs(l, op) {
    const neg = op === '!=';
    if (l.t === 'redir' && l.e.t === 'id' && (l.e.name === 'hitdefattr' || l.e.name === 'animelem')) return { t: 'redir', which: l.which, arg: l.arg, e: this.eqRhs(l.e, op) };
    if (l.t === 'id' && l.name === 'animelem') {
      const n = this.bin(8); let cmp = '=', val = null;
      const OPS = ['=', '!=', '<', '>', '<=', '>='], isOp = (o) => o && o.k === 'op' && OPS.includes(o.v);
      // MUGEN also takes "AnimElem = 2 > 0", with the comma left out
      if (!this.inArgs && (this.eat(',') || isOp(this.peek()))) { const o = this.peek(); if (isOp(o)) { cmp = o.v; this.i++; } val = this.bin(8); }
      return { t: 'animelem', n, cmp, val, neg };
    }
    if (l.t === 'id' && l.name === 'hitdefattr') {
      const flags = this.take(); const attrs = [];
      while (!this.inArgs && this.eat(',')) attrs.push(this.take());
      return { t: 'hitdefattr', flags, attrs, neg };
    }
    if (l.t === 'id' && l.name === 'timemod' && !this.inArgs) {   // TimeMod = divisor, remainder
      const d = this.bin(8); this.need(','); const r = this.bin(8);
      return { t: 'eq', a: { t: 'bin', op: '%', a: { t: 'id', name: 'time', args: [] }, b: d }, b: r, neg };
    }
    if (this.isInterval()) {
      const open = this.peek().v; this.i++;
      const lo = this.bin(8); this.need(',');
      const hi = this.bin(8);
      const close = this.peek().v; this.i++;
      return { t: 'interval', a: l, lo, hi, loInc: open === '[', hiInc: close === ']', neg };
    }
    const r = this.bin(7);
    return { t: 'eq', a: l, b: r, neg };
  }
  take() { const x = this.peek(); this.i++; return String(x.v).toUpperCase(); }
  primary() {
    const x = this.peek();
    if (!x) throw new Error('Unexpected end in: ' + this.src);
    this.i++;
    if (x.k === 'num') return { t: 'num', v: x.v, float: x.f };
    if (x.k === 'str') return { t: 'str', v: x.v };
    if (x.k === 'op' && x.v === '(') {
      const sv = this.inArgs; this.inArgs = 0; let e = this.bin(0);
      // "(PlayerID(n), Facing)": a redirection written inside parentheses
      if (this.isOp(',') && e.t === 'id' && REDIR.has(e.name)) { this.i++; const rest = this.unary(); e = { t: 'redir', which: e.name, arg: e.args[0], e: rest }; }
      this.inArgs = sv; this.need(')'); return e;
    }
    if (x.k !== 'id') throw new Error('Unexpected "' + x.v + '" in: ' + this.src);
    const name = x.v.toLowerCase();
    let args = null;
    if (this.isOp('(')) {
      this.i++; args = [];
      if (RAWARG(name)) { args.push({ t: 'str', v: String(this.peek().v) }); this.i++; }
      else if (!this.isOp(')')) { this.inArgs++; do { args.push(this.bin(0)); } while (this.eat(',')); this.inArgs--; }
      this.need(')');
    }
    if (REDIR.has(name) && this.isOp(',')) {
      this.i++;
      const rest = this.unary();
      return { t: 'redir', which: name, arg: args && args[0], e: rest };
    }
    if (!args && STR_CONST.test(x.v) && !AXIS.has(name)) return { t: 'str', v: x.v.toUpperCase() };
    let full = name;
    if (!args && AXIS.has(name)) { const a = this.peek(); if (a && a.k === 'id' && /^[xyz]$/i.test(a.v)) { this.i++; full = name + ' ' + a.v.toLowerCase(); } }
    return { t: 'id', name: full, args: args || [], float: FLOAT_TRIG.has(full) || (name.startsWith('const') && args && /^(velocity|movement)/i.test(args[0].v || '')) };
  }
}

const bool = v => (v ? 1 : 0);
const truthy = v => (v instanceof Set ? v.size > 0 : !!v && v !== 0);
const eqv = (a, b) => {
  if (a instanceof Set) return a.has(b);
  if (typeof a === 'string' || typeof b === 'string') return String(a).toUpperCase() === String(b).toUpperCase();
  return a === b;
};
const num = v => (typeof v === 'number' ? v : v instanceof Set ? v.size : 0);

export function compile(src, T, warn) {
  const ast = new Parser(src).parse();
  return gen(ast, T, warn || (() => {}));
}

function gen(n, T, warn) {
  switch (n.t) {
    case 'num': { const v = n.v; return () => v; }
    case 'str': { const v = n.v; return () => v; }
    case 'un': {
      const a = gen(n.a, T, warn);
      if (n.op === '!') return p => bool(!truthy(a(p)));
      if (n.op === '-') return p => -num(a(p));
      return p => ~num(a(p));
    }
    case 'bin': {
      const a = gen(n.a, T, warn), b = gen(n.b, T, warn), fl = n.float;
      switch (n.op) {
        case '||': return p => bool(truthy(a(p)) || truthy(b(p)));
        case '&&': return p => bool(truthy(a(p)) && truthy(b(p)));
        case '^^': return p => bool(truthy(a(p)) !== truthy(b(p)));
        case '|': return p => num(a(p)) | num(b(p));
        case '&': return p => num(a(p)) & num(b(p));
        case '^': return p => num(a(p)) ^ num(b(p));
        case '<': return p => bool(num(a(p)) < num(b(p)));
        case '<=': return p => bool(num(a(p)) <= num(b(p)));
        case '>': return p => bool(num(a(p)) > num(b(p)));
        case '>=': return p => bool(num(a(p)) >= num(b(p)));
        case '+': return p => num(a(p)) + num(b(p));
        case '-': return p => num(a(p)) - num(b(p));
        case '*': return p => num(a(p)) * num(b(p));
        case '/': return fl ? p => { const d = num(b(p)); return d === 0 ? 0 : num(a(p)) / d; } : p => { const d = num(b(p)); return d === 0 ? 0 : Math.trunc(num(a(p)) / d); };
        case '%': return p => { const d = Math.trunc(num(b(p))); return d === 0 ? 0 : Math.trunc(num(a(p))) % d; };
        case '**': return p => Math.pow(num(a(p)), num(b(p)));
      }
      throw new Error('bad op ' + n.op);
    }
    case 'eq': { const a = gen(n.a, T, warn), b = gen(n.b, T, warn), neg = n.neg; return p => bool(eqv(a(p), b(p)) !== neg); }
    case 'interval': {
      const a = gen(n.a, T, warn), lo = gen(n.lo, T, warn), hi = gen(n.hi, T, warn);
      return p => { const v = num(a(p)), l = num(lo(p)), h = num(hi(p)); const r = (n.loInc ? v >= l : v > l) && (n.hiInc ? v <= h : v < h); return bool(r !== n.neg); };
    }
    case 'animelem': {
      const nf = gen(n.n, T, warn), vf = n.val ? gen(n.val, T, warn) : null;
      return p => {
        const t = T.animelemtime(p, num(nf(p)));
        if (Number.isNaN(t)) return bool(n.neg);
        const target = vf ? num(vf(p)) : 0;
        const ops = { '=': t === target, '!=': t !== target, '<': t < target, '>': t > target, '<=': t <= target, '>=': t >= target };
        return bool(ops[n.cmp]);
      };
    }
    case 'hitdefattr': return p => bool(T.hitdefattr(p, n.flags, n.attrs) !== n.neg);
    case 'assign': {
      const ix = gen(n.idx, T, warn), e = gen(n.e, T, warn), k = n.kind;
      return p => { const i = num(ix(p)) | 0, v = num(e(p)); const arr = k === 'var' ? p.vars : k === 'fvar' ? p.fvars : k === 'sysvar' ? p.sysvars : p.sysfvars; arr[i] = (k === 'var' || k === 'sysvar') ? Math.trunc(v) : v; return arr[i]; };
    }
    case 'redir': {
      const af = n.arg ? gen(n.arg, T, warn) : null, e = gen(n.e, T, warn);
      return p => { const q = p.redirect(n.which, af ? num(af(p)) : undefined); return q ? e(q) : 0; };
    }
    case 'id': {
      const name = n.name;
      if (name === 'ifelse' || name === 'cond') { const [c, a, b] = n.args.map(x => gen(x, T, warn)); return p => (truthy(c(p)) ? a(p) : b(p)); }
      const args = n.args.map(x => gen(x, T, warn));
      const M = { abs: Math.abs, floor: Math.floor, ceil: Math.ceil, sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, exp: Math.exp, ln: Math.log, sqrt: Math.sqrt };
      if (M[name]) { const f = M[name], a = args[0]; return p => f(num(a(p))); }
      if (name === 'log') return p => Math.log(num(args[1](p))) / Math.log(num(args[0](p)));
      if (name === 'min') return p => Math.min(num(args[0](p)), num(args[1](p)));
      if (name === 'max') return p => Math.max(num(args[0](p)), num(args[1](p)));
      const f = T[name];
      if (!f) { warn('Unknown trigger: ' + name); return () => 0; }
      return p => f(p, ...args.map(a => a(p)));
    }
  }
  throw new Error('bad node ' + n.t);
}

// Split "a, b(1,2), c" at top-level commas.
const REDIR_TAIL = /(^|[^A-Za-z0-9_.])(parent|root|enemy|enemynear|p2|p3|p4|target|partner|helper|playerid|p1)\s*(\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))?\s*$/i;
export function splitTop(s) {
  const out = []; let d = 0, q = false, cur = '';
  for (const c of s) {
    if (c === '"') q = !q;
    if (!q && c === ',' && d === 0 && REDIR_TAIL.test(cur)) { cur += c; continue; }
    if (!q) { if (c === '(' || c === '[') d++; else if (c === ')' || c === ']') d--; else if (c === ',' && d === 0) { out.push(cur.trim()); cur = ''; continue; } }
    cur += c;
  }
  if (cur.trim() !== '' || out.length) out.push(cur.trim());
  return out;
}
export { truthy, num };
