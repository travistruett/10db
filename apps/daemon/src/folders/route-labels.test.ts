import { describe, expect, it } from 'vitest';
import { isNavFile } from './route-labels';

describe('isNavFile', () => {
  it('reads a sidebar file whatever its casing or separators', () => {
    for (const name of ['SideBar.tsx', 'side-bar.tsx', 'Sidebar.tsx', 'side_bar.tsx']) {
      expect(isNavFile(`src/components/${name}`), name).toBe(true);
    }
  });

  it('does not read navigate.ts or test files as nav files', () => {
    for (const path of [
      'src/navigate.ts',
      'src/components/SideBar.test.tsx',
      'src/components/Sidebar.spec.tsx',
      'e2e/sidebar.ts',
    ]) {
      expect(isNavFile(path), path).toBe(false);
    }
  });
});
