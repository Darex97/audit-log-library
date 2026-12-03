// Real IndexedDB semantics in Node (happy-dom has none).
import 'fake-indexeddb/auto';
import { afterEach, vi } from 'vitest';
import { destroyAll } from './helpers';

afterEach(async () => {
  await destroyAll();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
