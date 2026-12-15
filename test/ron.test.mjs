import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRon, field, shortValue, canonical, RonError } from '../src/ron.mjs';

test('parses the core RON shapes cadrs writes', () => {
  const ast = parseRon(`(
    a: 1,
    b: [1, 2, 3],
    c: "hello",
    d: Some(Top),
    e: r#None,
    f: (x: 1.5, y: -2),
    g: Sketch((plane: Some(Top), geometry: (points: []))),
    h: (1, 2),
  )`);
  assert.equal(ast.t, 'struct');
  assert.equal(field(ast, 'a').v, 1);
  assert.deepEqual(field(ast, 'b').items.map((x) => x.v), [1, 2, 3]);
  assert.equal(field(ast, 'c').v, 'hello');
  assert.equal(field(ast, 'd').t, 'variant');
  assert.equal(field(ast, 'd').name, 'Some');
  assert.equal(field(ast, 'e').v, 'None');
  assert.equal(field(ast, 'e').t, 'ident');
  assert.equal(field(field(ast, 'f'), 'x').v, 1.5);
  const g = field(ast, 'g');
  assert.equal(g.name, 'Sketch');
  assert.equal(g.value.t, 'tuple');
  const geom = field(g.value.items[0], 'geometry');
  assert.deepEqual(field(geom, 'points').items, []);
  assert.equal(field(ast, 'h').t, 'tuple');
});

test('keeps huge integers and floats without losing their spelling', () => {
  const ast = parseRon('(big: 2057905171405320881, small: 1e-9, neg: -0.5, zero: -0.0)');
  assert.equal(field(ast, 'big').raw, '2057905171405320881');
  assert.equal(field(ast, 'small').raw, '1e-9');
  assert.equal(field(ast, 'neg').v, -0.5);
  assert.equal(field(ast, 'zero').raw, '-0.0');
});

test('handles comments, escapes and raw identifiers', () => {
  const ast = parseRon(`// line comment
  (
    /* nested /* block */ comment */
    text: "a\\nb\\t\\"c\\"",
    raw: r#None,
    unit: (),
  )`);
  assert.equal(field(ast, 'text').v, 'a\nb\t"c"');
  assert.equal(field(ast, 'raw').v, 'None');
  assert.equal(field(ast, 'unit').t, 'unit');
});

test('distinguishes an empty tuple/unit from an empty struct', () => {
  assert.equal(parseRon('()').t, 'unit');
  assert.deepEqual(parseRon('(a: 1)').fields.map((f) => f.key), ['a']);
  assert.equal(parseRon('[]').t, 'list');
});

test('shortValue and canonical are stable for report output', () => {
  const ast = parseRon('(a: 1, b: "x", c: Some(Top), d: [1, 2])');
  assert.equal(canonical(ast), canonical(parseRon('(a: 1, b: "x", c: Some(Top), d: [1, 2])')));
  assert.match(shortValue(field(ast, 'c')), /Some/);
  assert.equal(shortValue(field(ast, 'd')), '[2 items]');
});

test('bad input reports a location', () => {
  assert.throws(() => parseRon('(a: 1, b: "unterminated)'), (e) => e instanceof RonError && e.line === 1);
  assert.throws(() => parseRon('(a: 1) trailing'), RonError);
  assert.throws(() => parseRon('(a 1)'), RonError);
});
