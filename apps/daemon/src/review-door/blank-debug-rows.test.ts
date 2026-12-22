import { describe, expect, it } from 'vitest';
import { createRowBlanker } from './blank-debug-rows';

const quiet = (): void => undefined;

/** Rows as React 19.2 writes them to its debug channel, and what may reach a reviewer of each. */
const ROWS: readonly (readonly [what: string, row: string, passed: string])[] = [
  ['the clock', ':N1766361600000.25\n', ':N1766361600000.25\n'],
  ['a clock that is not a number', ':N"SECRET"\n', ''],
  [
    'a component of the browser',
    '2:I["[project]/a.js",["/_next/a.js"],"A"]\n',
    '2:I["[project]/a.js",["/_next/a.js"],"A"]\n',
  ],
  [
    'a component of the server',
    '1a:{"name":"SECRET","key":null,"env":"Server","owner":"$1b","stack":[["SECRET","/Users/SECRET/page.js",12,3,1,1,true]],"props":{"user":"$1c:value"}}\n',
    '1a:{"name":"","key":null,"env":"","owner":"$1b","stack":[["","",0,0,0,0,false]],"props":{"user":"$1c:value"}}\n',
  ],
  [
    'values of each kind',
    '3:{"passwordHash":"SECRET","pin":48151623,"isAdmin":true,"none":"$undefined","at":"$D2026-12-22T00:00:00.000Z","id":"$n48151623","run":"$E(() => SECRET)","name":"$SSECRET","price":"$$5","list":["SECRET",1.5]}\n',
    '3:{"passwordHash":"","pin":0,"isAdmin":false,"none":"$undefined","at":"","id":"","run":"","name":"","price":"","list":["",0]}\n',
  ],
  [
    'names that are values, and a reference through one',
    '4:{"sam@SECRET.example":"$5","cku2x9w8p0001":1,"48151623":2,"aria-label":"SECRET","again":"$4:sam@SECRET.example:x"}\n',
    '4:{"_0":0,"_1":"$5","_2":0,"aria-label":"","again":""}\n',
  ],
  [
    'an element',
    '5:["$","$L2","SECRET",{"children":"$@6"},"$1a",[],1]\n',
    '5:["$","$L2","",{"children":"$@6"},"$1a",[],0]\n',
  ],
  ['a value alone', '6:"SECRET"\n', '6:""\n'],
  ['a long text, told by its length', '7:T15,SECRET\n8:"not a row"\n', '7:T1, '],
  ['bytes, told by their length', '8:o6,SECRET', '8:o8,\0\0\0\0\0\0\0\0'],
  [
    'a wait',
    '9:J{"name":"SECRET","start":12.5,"end":13,"value":"$@6"}\n',
    '9:J{"name":"","start":0,"end":0,"value":"$@6"}\n',
  ],
  ['what a row is about', 'a:D"$1a"\na:D{"time":12.5}\n', 'a:D"$1a"\na:D{"time":0}\n'],
  ['a value that never comes', 'b:\n', 'b:\n'],
  [
    'an error',
    'c:E{"digest":"SECRET","name":"SECRET","message":"$5","stack":[],"env":"Server"}\n',
    'c:E{"digest":"","name":"Error","message":"","stack":[],"env":""}\n',
  ],
  ["the server's own console", ':W["log",[],null,"Server","SECRET"]\n', ''],
  ['a kind of row that is not known', 'd:Q{"SECRET":"SECRET"}\n', ''],
  ['a value that is not JSON', 'e:{SECRET}\n', 'e:""\n'],
];

describe('blanking the debug data a page waits for', () => {
  it.each(ROWS)('%s', (_what, row, passed) => {
    expect(createRowBlanker(quiet)(Buffer.from(row)).toString()).toBe(passed);
  });

  it('is the same however the rows are cut', () => {
    const all = Buffer.from(ROWS.map(([, row]) => row).join(''));
    const whole = createRowBlanker(quiet)(all).toString();
    expect(whole).not.toMatch(/SECRET|48151623/);
    for (const size of [1, 2, 3, 7, 64]) {
      const blank = createRowBlanker(quiet);
      let cut = '';
      for (let at = 0; at < all.length; at += size)
        cut += blank(all.subarray(at, at + size)).toString();
      expect(cut, `${String(size)} at a time`).toBe(whole);
    }
  });

  it('passes nothing more once it can no longer tell where a row starts, and says so once', () => {
    let told = 0;
    const blank = createRowBlanker(() => (told += 1));
    expect(blank(Buffer.from('1:Q{"new":1}\n2:"a"\nSECRET:"b"\n')).toString()).toBe('2:""\n');
    expect(blank(Buffer.from('3:"c"\n')).toString()).toBe('');
    expect(told).toBe(1);
  });
});
