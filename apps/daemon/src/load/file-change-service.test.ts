import { expect, test } from 'vitest';
import { parseFileChangeService } from './file-change-service';

test('reads the file-change service from ps, and nothing else that mentions its name', () => {
  const others = [
    '    1  16864 Sat Dec  5 03:39:41 2026     /sbin/launchd',
    '  812   2048 Sat Dec 12 11:02:07 2026     /opt/homebrew/bin/fseventsd-watch',
  ];
  const service =
    '  349 6997280 Sat Dec  5 03:40:33 2026     /System/Library/Frameworks/CoreServices.framework/Versions/A/Frameworks/FSEvents.framework/Versions/A/Support/fseventsd';

  expect(parseFileChangeService([...others, service, ''].join('\n'))).toEqual({
    pid: 349,
    startedAt: 'Sat Dec 5 03:40:33 2026',
    rssBytes: 6_997_280 * 1024,
  });
  expect(parseFileChangeService(others.join('\n'))).toBeNull();
});
