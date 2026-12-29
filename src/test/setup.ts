import '@testing-library/jest-dom/vitest';
import { afterAll, afterEach, beforeEach } from 'vitest';
import {
  installCanvas2DTestStub,
  resetCanvas2DTestState,
  uninstallCanvas2DTestStub,
} from './canvas2dStub';

// Node 25+/26 defines a global localStorage getter that resolves to undefined
// without --localstorage-file, which prevents Vitest 3 jsdom from exposing it.
if (typeof window !== 'undefined' && typeof window.localStorage?.getItem !== 'function') {
  const store = new Map<string, string>();
  const memoryStorage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: memoryStorage,
  });
}

// jsdom has no Canvas 2D implementation and logs "Not implemented" errors for
// every production canvas painter. Install a recording, pixel-backed test double
// instead so renderers actually execute and tests can assert draw calls/params.
installCanvas2DTestStub();
beforeEach(() => {
  resetCanvas2DTestState();
});
afterEach(() => {
  resetCanvas2DTestState();
});
afterAll(() => {
  uninstallCanvas2DTestStub();
});
