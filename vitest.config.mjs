import { defineConfig } from 'vitest/config';

// Must be set before any app module loads env.js (also works on Windows, no cross-env needed).
process.env.NODE_ENV = 'test';

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./tests/setup/global.js'],
    env: { NODE_ENV: 'test' },
    fileParallelism: false, // one shared test database
    testTimeout: 20000,
    hookTimeout: 60000,
    include: ['tests/**/*.test.js'],
  },
});
