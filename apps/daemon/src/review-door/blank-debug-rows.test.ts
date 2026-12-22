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
  ['a component of the browser in a form not known', '2:I["SECRET",{"SECRET":1}]\n', ''],
  [
    'a component of the server',
    '1a:{"name":"SECRET","key":null,"env":"Server","owner":"$1b","stack":[["SECRET","/Users/SECRET/page.js",12,3,1,1,true]],"props":{"SECRET":"$1c"}}\n',
    '1a:{"name":"","key":null,"env":"","owner":"$1b","stack":[["","",0,0,0,0,false]],"props":{"_0":"$1c"}}\n',
  ],
  [
    'values of each kind',
    '3:["SECRET",48151623,true,"$undefined","$D2026-12-22T00:00:00.000Z","$n48151623","$E(() => SECRET)","$SSECRET","$$5","$NaN",[1.5]]\n',
    '3:["",0,false,"$undefined","","","","","","",[0]]\n',
  ],
  [
    'names the app gave, which may be values',
    '4:{"SECRET":"$5","sam@SECRET.example":1,"1001":2,"_0":3,"value":{"SECRET":4}}\n',
    '4:{"_0":0,"_1":"$5","_2":0,"_3":0,"value":{"_0":0}}\n',
  ],
  [
    "references, by React's own names and by the app's",
    '4:["$1a:props","$1a:owner:stack","$1:SECRET:name","$1:props:1001","$1:SECRET"]\n',
    '4:["$1a:props","$1a:owner:stack","","",""]\n',
  ],
  [
    'an element',
    '5:["$","$L2","SECRET",{"SECRET":"$@6"},"$1a",[],1]\n',
    '5:["$","$L2","",{"_0":"$@6"},"$1a",[],0]\n',
  ],
  ['a value alone', '6:"SECRET"\n', '6:""\n'],
  ['a long text, told by its length', '7:T15,SECRET\n8:"not a row"\n', '7:""\n'],
  ['bytes, told by their length', '8:o6,SECRET', '8:""\n'],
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
    expect(whole).not.toMatch(/SECRET|48151623|1001/);
    for (const size of [1, 2, 3, 7, 64]) {
      const blank = createRowBlanker(quiet);
      let cut = '';
      for (let at = 0; at < all.length; at += size)
        cut += blank(all.subarray(at, at + size)).toString();
      expect(cut, `${String(size)} at a time`).toBe(whole);
    }
  });

  it.each([
    ['a kind of row', '1:Q{"new":1}\n'],
    ['a row that is not JSON', '1:{SECRET}\n'],
    ['a row that does not start as one', 'SECRET:"b"\n'],
    ['a length no row has', '1:Tffffffffff,'],
  ])('says once that it does not know %s', (_what, row) => {
    let told = 0;
    const blank = createRowBlanker(() => (told += 1));
    expect(blank(Buffer.from(`${row}${row}`)).toString()).not.toContain('SECRET');
    expect(told).toBe(1);
  });

  it('passes nothing more once it can no longer tell where a row starts', () => {
    const blank = createRowBlanker(quiet);
    expect(blank(Buffer.from('2:"a"\nSECRET:"b"\n')).toString()).toBe('2:""\n');
    expect(blank(Buffer.from('3:"c"\n')).toString()).toBe('');
  });
});
