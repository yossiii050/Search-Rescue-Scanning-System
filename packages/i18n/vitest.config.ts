import { defineConfig } from 'vitest/config';

// scripts/*.test.mjs are node:test files and run through `node --test`.
export default defineConfig({ test: { include: ['src/**/*.test.ts'] } });
