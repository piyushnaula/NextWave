/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  moduleNameMapper: { '^@nextwave/shared$': '<rootDir>/../shared/src/index.ts' },
  transform: { '^.+\.ts$': ['ts-jest', { tsconfig: { module: 'commonjs', isolatedModules: true } }] },
};
