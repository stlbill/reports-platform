import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['**/node_modules/**', '**/dist/**'] },

  js.configs.recommended,

  // Server-side: Node globals, console allowed
  {
    files: ['**/server.js', 'start-all.js'],
    languageOptions: {
      globals: globals.node,
    },
    rules: {
      'no-console': 'off',
    },
  },

  // Client-side: browser globals (public scripts + shared UI components)
  {
    files: ['**/public/**/*.js', 'shared/**/*.js'],
    languageOptions: {
      globals: {
        ...globals.browser,
        FilterBuilder: 'readonly',
      },
    },
  },
];
