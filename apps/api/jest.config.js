/** @type {import('jest').Config} */
const common = {
  testEnvironment: 'node',
  rootDir: '.',
  moduleNameMapper: {
    '^@nextwave/shared$': '<rootDir>/../../packages/shared/src/index.ts',
    '^@nextwave/canvas-core$': '<rootDir>/../../packages/canvas-core/src/index.ts',
  },
  transform: { '^.+\\.ts$':['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }] },
};
module.exports = {
  // Integration tests hold pooled sockets (undici keep-alive, BullMQ) for a few seconds after close.
  forceExit: true,
  projects: [
    { ...common, displayName: 'unit', testMatch: ['<rootDir>/src/**/*.spec.ts'] },
    {
      ...common,
      displayName: 'integration',
      testMatch: ['<rootDir>/test/**/*.int-spec.ts'],
      globalSetup: '<rootDir>/test/global-setup.ts',
      setupFiles: ['<rootDir>/test/env.ts'],
    },
  ],
};
