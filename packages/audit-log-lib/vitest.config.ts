import { defineConfig } from 'vitest/config';

// Separate from vite.config.ts so tests don't run the library build plugins
// (vite-plugin-dts). See docs/testovi.md for how the tests are set up.
export default defineConfig({
  test: {
    environment: 'happy-dom',
    include: ['test/**/*.test.ts'],
    setupFiles: ['./test/setup.ts'],
    // A few tests wait out the real 2 s reconnect backoff.
    testTimeout: 10_000,
  },
});
