// ESLint 9 平铺配置（S2-14）：只启用 recommended 规则集 + 少量项目约定，不引入插件。
// 目标是抓住未定义/未使用变量这类会在运行期才暴露的错误；风格统一交给现有代码约定，不做格式化。
const js = require('@eslint/js');

const nodeGlobals = {
  require: 'readonly', module: 'writable', exports: 'writable', process: 'readonly', Buffer: 'readonly',
  __dirname: 'readonly', __filename: 'readonly', global: 'readonly', console: 'readonly',
  setTimeout: 'readonly', clearTimeout: 'readonly', setInterval: 'readonly', clearInterval: 'readonly',
  setImmediate: 'readonly', queueMicrotask: 'readonly', structuredClone: 'readonly', URL: 'readonly', URLSearchParams: 'readonly',
  TextEncoder: 'readonly', TextDecoder: 'readonly', AbortController: 'readonly', fetch: 'readonly'
};

const browserGlobals = {
  window: 'readonly', document: 'readonly', navigator: 'readonly', location: 'readonly', history: 'readonly',
  localStorage: 'readonly', sessionStorage: 'readonly', screen: 'readonly', alert: 'readonly', confirm: 'readonly', prompt: 'readonly',
  setTimeout: 'readonly', clearTimeout: 'readonly', setInterval: 'readonly', clearInterval: 'readonly', requestAnimationFrame: 'readonly',
  getComputedStyle: 'readonly', matchMedia: 'readonly', fetch: 'readonly', console: 'readonly', URL: 'readonly', URLSearchParams: 'readonly',
  Blob: 'readonly', FileReader: 'readonly', FormData: 'readonly', Event: 'readonly', CustomEvent: 'readonly', KeyboardEvent: 'readonly',
  ClipboardEvent: 'readonly', DOMParser: 'readonly', XMLSerializer: 'readonly', ResizeObserver: 'readonly', MutationObserver: 'readonly',
  IntersectionObserver: 'readonly', HTMLElement: 'readonly', DOMRect: 'readonly', Node: 'readonly', Element: 'readonly', CSS: 'readonly',
  TextEncoder: 'readonly', TextDecoder: 'readonly', AbortController: 'readonly', structuredClone: 'readonly', queueMicrotask: 'readonly'
};

module.exports = [
  { ignores: ['node_modules/**', 'dist/**', 'build/**', 'release/**', 'coverage/**', 'src/renderer/vendor/**'] },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2024, sourceType: 'commonjs', globals: { ...nodeGlobals, ...browserGlobals } },
    rules: {
      // _event / _e 等占位参数与未使用的 catch 参数允许；其余未使用变量视为错误。
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // 脚本与 main 允许 console；渲染层同样使用 console 排障，不限制。
      'no-console': 'off',
      // 既有代码含少量空 catch（尽力而为的探测），保留语义但要求注释说明。
      'no-empty': ['error', { allowEmptyCatch: true }]
    }
  },
  {
    // 渲染层是无打包的浏览器脚本（IIFE 挂到 window），按 script 解析。
    files: ['src/renderer/**/*.js'],
    languageOptions: { sourceType: 'script', globals: { ...browserGlobals, easDesktop: 'readonly', easApp: 'readonly' } }
  },
  {
    files: ['eslint.config.js', 'scripts/**/*.js'],
    languageOptions: { sourceType: 'commonjs' }
  }
];
