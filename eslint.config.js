import babelParser from '@babel/eslint-parser'

// Babel only parses TS/TSX. TypeScript handles names, unused bindings and types.
function typescript(files, plugins) {
  return {
    files,
    languageOptions: {
      parser: babelParser,
      parserOptions: {
        requireConfigFile: false,
        babelOptions: {
          babelrc: false,
          configFile: false,
          parserOpts: { plugins },
        },
      },
    },
  }
}

export default [
  { ignores: ['.vite/**', 'dist/**', 'coverage/**', 'playwright-report/**', 'test-results/**'] },
  typescript(['**/*.ts'], ['typescript']),
  typescript(['**/*.tsx'], ['typescript', 'jsx']),
  {
    rules: {
      eqeqeq: ['error', 'always'],
      'no-cond-assign': ['error', 'always'],
      'no-constant-binary-expression': 'error',
      'no-debugger': 'error',
      'no-dupe-else-if': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-empty': 'error',
      'no-eval': 'error',
      'no-ex-assign': 'error',
      'no-self-assign': 'error',
      'no-unreachable': 'error',
      'no-unsafe-finally': 'error',
      'use-isnan': 'error',
    },
  },
]
