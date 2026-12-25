import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AccountId } from '@10db/contracts';
import type { ConversationItemRow } from '@10db/db';
import { describe, expect, it } from 'vitest';
import { combined } from './explore-turns';
import { imagesWithinBudget, pathImageReasons } from './picture-budget';
import { pictureLimitsFor } from './picture-limits';

const MIB = 1024 * 1024;
const bedrock = pictureLimitsFor('bedrock');

const ONE_PIXEL_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('the pictures one request may hold', () => {
  it('sends no picture past the count, however small, and says that is why', () => {
    const storedPath = join(mkdtempSync(join(tmpdir(), 'pictures-')), 'a.png');
    writeFileSync(storedPath, Buffer.from(ONE_PIXEL_PNG, 'base64'));
    const files = ['a', 'b'].map((id) => ({
      id,
      name: `${id}.png`,
      mediaType: 'image/png',
      size: 70,
      storedPath,
    }));
    expect([...pathImageReasons(files, files, 0, bedrock, 599)]).toEqual([['b', 'too-many']]);
  });

  const on = (launchId: string): number =>
    pictureLimitsFor('bedrock', { accountId: 'acc_x' as AccountId, launchId }).maxPictures;

  it('is 100 for a model with a window under 1M and 600 for any other', () => {
    for (const small of [
      'claude-haiku-4-5',
      'us.anthropic.claude-haiku-4-5-20251001-v1:0',
      'anthropic/claude-haiku-4.5',
      'claude-sonnet-4-20250514',
      'claude-sonnet-4-5',
      'claude-opus-4-1-20250805',
      'anthropic.claude-3-5-sonnet-20241022-v2:0',
    ])
      expect(on(small), small).toBe(100);
    for (const large of [
      'haiku',
      'claude-haiku-5-5',
      'claude-sonnet-5-5',
      'claude-sonnet-4-6',
      'anthropic/claude-sonnet-4.6',
      'claude-opus-5-5',
      'us.anthropic.claude-opus-4-8-v1',
      'claude-fable-5-1',
      'claude-sonnet-4-5[1m]',
      'gpt-6-codex',
    ])
      expect(on(large), large).toBe(600);
  });
});

describe('starters sent as one message', () => {
  it('tells each how many picture bytes the ones ahead of it send', () => {
    const data = Buffer.alloc(3 * MIB).toString('base64');
    const ahead: number[] = [];
    // The callback reads nothing of the item, so any two values stand for two starters.
    const items = [{}, {}] as unknown as ConversationItemRow[];
    combined(items, (_item, _pictures, bytesAhead) => {
      ahead.push(bytesAhead);
      const images = [{ mediaType: 'image/png' as const, data, path: '/a.png' }];
      return { text: '', images, blocks: [], sent: () => undefined };
    });
    expect(ahead).toEqual([0, 3 * MIB]);
  });
});

describe('imagesWithinBudget', () => {
  it('sends what fits in order, and nothing once the conversation is full', () => {
    expect(imagesWithinBudget([MIB, MIB, 5 * MIB], 0, bedrock)).toEqual([0, 1]);
    expect(imagesWithinBudget([MIB], bedrock.inlineMaxBytes - MIB / 2, bedrock)).toEqual([]);
  });
});
