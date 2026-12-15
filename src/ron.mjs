// A small, dependency-free RON (Rusty Object Notation) reader.
//
// It parses the subset of RON that cadrs writes into `document.ron`: structs
// `(field: value, ...)`, tuples `(a, b)`, lists `[a, b]`, maps `{k: v}`,
// strings, numbers, booleans, unit identifiers, raw identifiers (`r#None`) and
// enum variants `Name(payload)`. It keeps the tree generic and lossless enough
// for structural comparison; it is not a serde replacement.
//
// AST nodes:
//   { t: 'struct', fields: [{ key, value }] }
//   { t: 'tuple', items: [value] }
//   { t: 'list', items: [value] }
//   { t: 'map', entries: [{ key, value }] }
//   { t: 'variant', name, value: value | null }
//   { t: 'ident', v }
//   { t: 'string', v }
//   { t: 'number', raw, v }        // v is a Number when finite, raw is kept
//   { t: 'bool', v }
//   { t: 'char', v }
//   { t: 'unit' }                  // ()

export class RonError extends Error {
  constructor(message, src, pos) {
    const before = src.slice(0, pos);
    const line = before.split('\n').length;
    const col = pos - before.lastIndexOf('\n');
    super(`${message} at line ${line}, column ${col}`);
    this.name = 'RonError';
    this.pos = pos;
    this.line = line;
    this.column = col;
  }
}

const IDENT_START = /[A-Za-z_]/;
const IDENT_PART = /[A-Za-z0-9_]/;

class Reader {
  constructor(src) {
    this.src = src;
    this.pos = 0;
    this.len = src.length;
  }

  fail(message) {
    throw new RonError(message, this.src, this.pos);
  }

  skipTrivia() {
    for (;;) {
      while (this.pos < this.len && /\s/.test(this.src[this.pos])) this.pos++;
      if (this.src.startsWith('//', this.pos)) {
        const nl = this.src.indexOf('\n', this.pos);
        this.pos = nl < 0 ? this.len : nl + 1;
        continue;
      }
      if (this.src.startsWith('/*', this.pos)) {
        // RON block comments may nest.
        let depth = 0;
        while (this.pos < this.len) {
          if (this.src.startsWith('/*', this.pos)) { depth++; this.pos += 2; }
          else if (this.src.startsWith('*/', this.pos)) { depth--; this.pos += 2; if (depth === 0) break; }
          else this.pos++;
        }
        if (depth !== 0) this.fail('unterminated block comment');
        continue;
      }
      break;
    }
  }

  peek() {
    this.skipTrivia();
    return this.src[this.pos];
  }

  expect(ch) {
    this.skipTrivia();
    if (this.src[this.pos] !== ch) this.fail(`expected '${ch}', found ${JSON.stringify(this.src.slice(this.pos, this.pos + 12))}`);
    this.pos++;
  }

  parseString() {
    if (this.src[this.pos] !== '"') this.fail('expected string');
    this.pos++;
    let out = '';
    while (this.pos < this.len) {
      const c = this.src[this.pos++];
      if (c === '"') return out;
      if (c !== '\\') { out += c; continue; }
      const e = this.src[this.pos++];
      switch (e) {
        case 'n': out += '\n'; break;
        case 'r': out += '\r'; break;
        case 't': out += '\t'; break;
        case '0': out += '\0'; break;
        case '\\': out += '\\'; break;
        case '"': out += '"'; break;
        case "'": out += "'"; break;
        case 'x': {
          const hex = this.src.slice(this.pos, this.pos + 2);
          this.pos += 2;
          out += String.fromCharCode(parseInt(hex, 16));
          break;
        }
        case 'u': {
          if (this.src[this.pos] === '{') {
            const close = this.src.indexOf('}', this.pos);
            if (close < 0) this.fail('unterminated \\u{...} escape');
            out += String.fromCodePoint(parseInt(this.src.slice(this.pos + 1, close), 16));
            this.pos = close + 1;
          } else {
            const hex = this.src.slice(this.pos, this.pos + 4);
            this.pos += 4;
            out += String.fromCharCode(parseInt(hex, 16));
          }
          break;
        }
        default:
          this.fail(`unknown string escape \\${e}`);
      }
    }
    this.fail('unterminated string');
  }

  parseChar() {
    // 'a', '\n', '\u{1F600}'
    this.pos++;
    let c = this.src[this.pos++];
    if (c === '\\') {
      const e = this.src[this.pos++];
      c = e === 'n' ? '\n' : e === 't' ? '\t' : e === 'r' ? '\r' : e === '0' ? '\0' : e;
    }
    if (this.src[this.pos] !== "'") this.fail('unterminated char literal');
    this.pos++;
    return c;
  }

  parseNumber() {
    const start = this.pos;
    if (this.src[this.pos] === '+' || this.src[this.pos] === '-') this.pos++;
    if (this.src.startsWith('0x', this.pos) || this.src.startsWith('0X', this.pos)) {
      this.pos += 2;
      while (this.pos < this.len && /[0-9a-fA-F_]/.test(this.src[this.pos])) this.pos++;
    } else {
      while (this.pos < this.len && /[0-9_]/.test(this.src[this.pos])) this.pos++;
      if (this.src[this.pos] === '.' && /[0-9]/.test(this.src[this.pos + 1] || '')) {
        this.pos++;
        while (this.pos < this.len && /[0-9_]/.test(this.src[this.pos])) this.pos++;
      }
      if (/[eE]/.test(this.src[this.pos] || '') && /[+-]?[0-9]/.test(this.src.slice(this.pos + 1, this.pos + 3))) {
        this.pos++;
        if (/[+-]/.test(this.src[this.pos])) this.pos++;
        while (this.pos < this.len && /[0-9_]/.test(this.src[this.pos])) this.pos++;
      }
    }
    const raw = this.src.slice(start, this.pos);
    const clean = raw.replace(/_/g, '');
    let v = Number(clean);
    if (/^[+-]?0[xX]/.test(clean)) v = parseInt(clean.replace(/^\+/, ''), 16);
    if (!Number.isFinite(v)) {
      // Keep huge integers and inf/NaN usable without losing their spelling.
      return { t: 'number', raw: clean, v: null, infinite: true };
    }
    return { t: 'number', raw: clean, v };
  }

  parseIdentName() {
    this.skipTrivia();
    if (this.src.startsWith('r#', this.pos)) {
      this.pos += 2;
    }
    if (!IDENT_START.test(this.src[this.pos] || '')) this.fail('expected identifier');
    const start = this.pos;
    this.pos++;
    while (this.pos < this.len && IDENT_PART.test(this.src[this.pos])) this.pos++;
    return this.src.slice(start, this.pos);
  }

  // Return the key name when the next tokens are `<key> :`, without consuming
  // them; otherwise return null. Keys in cadrs documents are strings or idents.
  peekKey() {
    this.skipTrivia();
    const save = this.pos;
    let key = null;
    if (this.src[this.pos] === '"') {
      try { key = this.parseString(); } catch (e) {
        if (!(e instanceof RonError)) throw e;
        this.pos = save;
        return null;
      }
    } else if (IDENT_START.test(this.src[this.pos] || '') || this.src.startsWith('r#', this.pos)) {
      key = this.parseIdentName();
    } else {
      return null;
    }
    this.skipTrivia();
    const isKey = this.src[this.pos] === ':' && key !== null;
    this.pos = save;
    return isKey ? key : null;
  }

  parseFields(close) {
    const fields = [];
    for (;;) {
      this.skipTrivia();
      if (this.src[this.pos] === close) { this.pos++; break; }
      const key = this.peekKey();
      if (key === null) this.fail('expected field name');
      this.parseKey();
      this.expect(':');
      const value = this.parseValue();
      fields.push({ key, value });
      this.skipTrivia();
      if (this.src[this.pos] === ',') { this.pos++; continue; }
      if (this.src[this.pos] === close) { this.pos++; break; }
      this.fail("expected ',' or closing bracket");
    }
    return fields;
  }

  parseKey() {
    this.skipTrivia();
    if (this.src[this.pos] === '"') return this.parseString();
    return this.parseIdentName();
  }

  parseMapContainer(close) {
    // Dispatches between struct `(a: 1, b: 2)`, tuple `(1, 2)` and map `{...}`.
    this.skipTrivia();
    if (this.src[this.pos] === close) {
      this.pos++;
      if (close === '}') return { t: 'map', entries: [] };
      // `()` is the unit value; an empty struct cannot be distinguished in RON.
      return { t: 'unit' };
    }
    if (this.peekKey() !== null) {
      const fields = this.parseFields(close);
      if (close === '}') return { t: 'map', entries: fields };
      return { t: 'struct', fields };
    }
    if (close === '}') {
      // Non-string/number keys in a map: not used by cadrs, but parse them
      // generically so the reader fails only on truly malformed input.
      const entries = [];
      for (;;) {
        this.skipTrivia();
        if (this.src[this.pos] === '}') { this.pos++; break; }
        const key = this.parseValue();
        this.expect(':');
        const value = this.parseValue();
        entries.push({ key, value });
        this.skipTrivia();
        if (this.src[this.pos] === ',') { this.pos++; continue; }
        if (this.src[this.pos] === '}') { this.pos++; break; }
        this.fail("expected ',' or '}'");
      }
      return { t: 'map', entries };
    }
    const items = [];
    for (;;) {
      this.skipTrivia();
      if (this.src[this.pos] === ')') { this.pos++; break; }
      items.push(this.parseValue());
      this.skipTrivia();
      if (this.src[this.pos] === ',') { this.pos++; continue; }
      if (this.src[this.pos] === ')') { this.pos++; break; }
      this.fail("expected ',' or ')'");
    }
    if (items.length === 0) return { t: 'unit' };
    return { t: 'tuple', items };
  }

  parseValue() {
    this.skipTrivia();
    const c = this.src[this.pos];
    if (c === undefined) this.fail('unexpected end of input');
    if (c === '"') return { t: 'string', v: this.parseString() };
    if (c === "'") return { t: 'char', v: this.parseChar() };
    if (c === '(') {
      this.pos++;
      const node = this.parseMapContainer(')');
      if (node.t === 'struct') return node;
      // `()` is the unit value; anything else is a tuple.
      if (node.t === 'tuple' && node.items.length === 0) return { t: 'unit' };
      return node;
    }
    if (c === '[') {
      this.pos++;
      const items = [];
      for (;;) {
        this.skipTrivia();
        if (this.src[this.pos] === ']') { this.pos++; break; }
        items.push(this.parseValue());
        this.skipTrivia();
        if (this.src[this.pos] === ',') { this.pos++; }
        else if (this.src[this.pos] === ']') { this.pos++; break; }
        else this.fail("expected ',' or ']'");
      }
      return { t: 'list', items };
    }
    if (c === '{') {
      this.pos++;
      return this.parseMapContainer('}');
    }
    if (c === '-' || c === '+' || (c >= '0' && c <= '9')) return this.parseNumber();
    const c2 = this.src[this.pos + 1];
    if (c === '.' && c2 >= '0' && c2 <= '9') return this.parseNumber(); // .5
    if (this.src.startsWith('r#', this.pos) || IDENT_START.test(c)) {
      // Read the identifier; a following '(' makes it an enum variant/struct.
      const rawIdent = this.parseIdentName();
      this.skipTrivia();
      if (this.src[this.pos] === '(') {
        this.pos++;
        const payload = this.parseMapContainer(')');
        return { t: 'variant', name: rawIdent, value: payload };
      }
      if (rawIdent === 'true') return { t: 'bool', v: true };
      if (rawIdent === 'false') return { t: 'bool', v: false };
      if (rawIdent === 'inf') return { t: 'number', raw: 'inf', v: Infinity, infinite: true };
      if (rawIdent === 'NaN') return { t: 'number', raw: 'NaN', v: NaN, infinite: true };
      return { t: 'ident', v: rawIdent };
    }
    this.fail(`unexpected character ${JSON.stringify(c)}`);
  }
}

// Parse a complete RON document. Throws RonError with line/column on bad input.
export function parseRon(src) {
  const r = new Reader(String(src));
  const value = r.parseValue();
  r.skipTrivia();
  if (r.pos !== r.len) r.fail('unexpected trailing input');
  return value;
}

// Convenience accessors for the generic AST. They never throw on a wrong shape;
// callers that need strictness should check and report it themselves.

export function isStruct(v) { return !!v && v.t === 'struct'; }
export function isVariant(v) { return !!v && v.t === 'variant'; }
export function isList(v) { return !!v && v.t === 'list'; }

export function field(node, key) {
  if (!isStruct(node)) return undefined;
  const f = node.fields.find((x) => x.key === key);
  return f ? f.value : undefined;
}

export function variantValue(node, name) {
  if (!isVariant(node) || (name !== undefined && node.name !== name)) return undefined;
  return node.value;
}

// Turn an AST value into something safe to print in a report line. Long values
// are clipped; structs/lists are summarised by size.
export function shortValue(node, max = 80) {
  if (!node) return 'none';
  let text;
  switch (node.t) {
    case 'struct': text = `{${node.fields.map((f) => f.key).join(', ')}}`; break;
    case 'tuple': text = `(${node.items.map((x) => shortValue(x, 24)).join(', ')})`; break;
    case 'list': text = `[${node.items.length} item${node.items.length === 1 ? '' : 's'}]`; break;
    case 'map': text = `{${node.entries.length} entr${node.entries.length === 1 ? 'y' : 'ies'}}`; break;
    case 'variant': text = `${node.name}(${shortValue(node.value, 30)})`; break;
    case 'ident': text = node.v; break;
    case 'string': text = JSON.stringify(node.v); break;
    case 'number': text = node.raw; break;
    case 'bool': text = String(node.v); break;
    case 'char': text = JSON.stringify(node.v); break;
    case 'unit': text = '()'; break;
    default: text = '?';
  }
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

// Canonical form used to match list items and as a stable equality key. Numbers
// keep their spelling (so 1 vs 1.0 differ), which is what we want when finding
// identical entries; the semantic diff applies numeric tolerance where useful.
export function canonical(node) {
  if (node == null) return 'null';
  switch (node.t) {
    case 'struct': return `{${node.fields.map((f) => `${JSON.stringify(f.key)}:${canonical(f.value)}`).join(',')}}`;
    case 'tuple': return `(${node.items.map(canonical).join(',')})`;
    case 'list': return `[${node.items.map(canonical).join(',')}]`;
    case 'map': return `{${node.entries.map((e) => `${canonical(e.key)}:${canonical(e.value)}`).join(',')}}`;
    case 'variant': return `${node.name}(${canonical(node.value)})`;
    case 'ident': return `#${node.v}`;
    case 'string': return JSON.stringify(node.v);
    case 'number': return `n:${node.raw}`;
    case 'bool': return node.v ? 'true' : 'false';
    case 'char': return `c:${JSON.stringify(node.v)}`;
    case 'unit': return '()';
    default: return '?';
  }
}
