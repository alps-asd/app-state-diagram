/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/src'],
  testMatch: ['**/*.test.ts'],
  moduleFileExtensions: ['ts', 'js'],
  coverageReporters: ['text', 'lcov'],
  moduleNameMapper: {
    '^(\\.{1,2}/.*)\\.js$': '$1',
    '^@alps-asd/app-state-diagram/(.*)\\.js$': '<rootDir>/../app-state-diagram/dist/$1.js',
  },
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        tsconfig: {
          module: 'commonjs',
          moduleResolution: 'node',
          baseUrl: '.',
          paths: {
            '@alps-asd/app-state-diagram/*': ['../app-state-diagram/dist/*'],
          },
        },
      },
    ],
  },
};
