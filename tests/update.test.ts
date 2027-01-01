import { expect, it, vi } from 'vitest';

vi.stubGlobal('window', {});
const { isNewer } = await import('../src/update');

it('knows a newer release', () => {
  expect(isNewer('v1.0.10', '1.0.9')).toBe(true);
  expect(isNewer('v1.1.0', '1.0.99')).toBe(true);
  expect(isNewer('v1.0.9', '1.0.9')).toBe(false);
  expect(isNewer('v1.0.9', '1.0.10')).toBe(false);
  expect(isNewer('v1.9.0', '2.0.0')).toBe(false);
  for (const bad of [undefined, 'latest', 'v2']) expect(isNewer(bad, '1.0.9')).toBe(false);
});
