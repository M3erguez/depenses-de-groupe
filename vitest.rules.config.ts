import { defineConfig } from 'vitest/config';

// Tests des règles Firestore : lancés par `npm run test:rules` (émulateur requis).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/rules.test.ts'],
    testTimeout: 60000,
    hookTimeout: 60000,
    fileParallelism: false,
  },
});
