/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 *
 */

const path = require('path');

const RESTRICTED = [
  {
    selector:
      'CallExpression[callee.object.name=/^(describe|it|test)$/][callee.property.name=/^(failing|only)$/]',
    message:
      '`only` hides the other tests, and a `failing` test is reported as passed.',
  },
  {
    selector:
      ':matches(Literal[value=/[a-z0-9]\\$[0-9]/i], TemplateElement[value.raw=/[a-z0-9]\\$[0-9]/i], Literal[regex.pattern=/[a-z0-9]\\\\\\$[0-9]/i])',
    message:
      'Rollup renumbers `name$1` when an unrelated module changes. Find the code by its behavior or by a stable text.',
  },
];

const RESTRICTED_IN_SOURCES = [
  {
    selector: "CallExpression[callee.name='structuredClone']",
    message:
      'A structured clone drops the token() marks of a definition, which are symbols. Copy the fields that you need.',
  },
  {
    selector:
      "CallExpression[callee.property.name=/^clear(?:Path|Scope)$/], CallExpression[callee.object.property.name='cache'][callee.property.name='clear']",
    message:
      'This cache of a library is shared with the other tools of the process. Clearing it corrupts their work.',
  },
  {
    selector: [
      'CallExpression',
      'BlockStatement[body.length=1] > ExpressionStatement > CallExpression',
      'BlockStatement[body.length=1] > ExpressionStatement > ChainExpression > CallExpression',
    ]
      .map(
        (body) =>
          `CallExpression[callee.property.name='catch'] > :function > ${body}[callee.property.name=/^(error|log|warn)$/]`,
      )
      .join(', '),
    message:
      'An agent cannot read a log line. Record the failure in the host failure of the session.',
  },
  {
    selector:
      'CatchClause > BlockStatement[body.length=1] > ExpressionStatement > CallExpression[callee.property.name=/^(error|log|warn)$/]',
    message:
      'An agent cannot read a log line. Record the failure in the host failure of the session.',
  },
  {
    selector:
      ':matches(Literal[raw=/[^\\u0000-\\u00ff]/], TemplateElement[value.raw=/[^\\u0000-\\u00ff]/])',
    message:
      'One character above U+00FF doubles the memory of the whole bundle. Write it as an escape.',
  },
];

const RESTRICTED_IN_ENTRIES = [
  {
    selector:
      'ThrowStatement > NewExpression[callee.name=/^(Range|Type)?Error$/]',
    message:
      'An agent needs a code to act on. Throw a PmsError with a diagnostic.',
  },
];

module.exports = {
  settings: {
    react: {
      pragma: 'React',
      version: '18.0',
      flowVersion: '0.261.2', // Flow version
    },
    'ft-flow': {
      onlyFilesWithFlowAnnotation: true,
    },
  },
  // babel parser to support ES6/7 features
  parser: 'hermes-eslint',
  extends: ['plugin:ft-flow/recommended', 'prettier'],
  plugins: ['ft-flow', 'react', 'headers'],
  env: {
    browser: true,
    es6: true,
    jest: true,
    node: true,
  },
  ignorePatterns: [
    // PandamStyle fixture projects stand in for third-party application code,
    // so they deliberately do not carry this repository's copyright header.
    // This covers each fixture's build output too (fixtures/*/generated/).
    'packages/compiler/__tests__/pandamstyle/fixtures',
    // PandamStyle regenerable run output is not source. These are the run
    // directories described in .gitignore. Only the rebuildable outputs are
    // skipped: the run directory itself keeps its durable evidence (REPORT.md,
    // env.json, summary.json, manifest.json, artifact-digests.txt, steps.tsv
    // and the per-step logs), and only the heavy artifacts below it do not.
    // The patterns are per-directory, so a run that does not exist yet is
    // treated exactly like one that does.
    'out-pandamstyle/',
    // A run directory may be nested deeper than `evidence/<batch>/` (the
    // benchmark laboratory keeps its verification runs under
    // `evidence/performance/<batch>/verify/`). Same rule: the run directory
    // keeps its durable evidence, the rebuildable payloads below it do not, and
    // a pilot work tree is not repository source.
    'evidence/**/artifacts/',
    'evidence/**/pilot/',
    // The benchmark laboratory's scratch root. The corpora under it are
    // GENERATED third-party-shaped fixtures, not repository source: they are
    // deliberately not formatted and not linted, exactly as the
    // `__tests__/pandamstyle/fixtures` tree above is not, and they are
    // regenerable from their committed manifests.
    '.pms-bench/',
    // Agentic evaluation inputs: fixture projects, task overlays, oracle
    // fixtures and held-out staging stand in for third-party applications,
    // and their bytes are digested into corpus.lock.json.
    'benchmarks/agentic/fixtures/',
    'benchmarks/agentic/tasks/',
    'benchmarks/agentic/heldout/',
    'evidence/*/artifacts/',
    'evidence/*/pilot/',
    'build',
    'coverage',
    // The CE-00.2 declaration classifier is source, not test-coverage output.
    '!tools/coverage/',
    'dist',
    'lib',
    'node_modules',
    // Third-party Flow declarations provide types, not repository source.
    'flow-typed/',
    '**/__mocks__/snapshot*',
    '**/*.d.ts',
  ],
  overrides: [
    {
      // TypeScript-family sources. The .mts and .cts entries are the ESM and
      // CommonJS TypeScript extensions; without them those files fall back to
      // the default hermes parser and are judged by the Flow type rules, which
      // reject TypeScript annotations. They match the surface extensions
      // rather than the tracked file count, so a future .cts file is parsed as
      // TypeScript from the moment it is added to the --ext list below.
      files: ['*.ts', '*.tsx', '*.mts', '*.cts'],
      parser: '@typescript-eslint/parser',
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
        ecmaFeatures: {
          jsx: true,
        },
      },
      rules: {
        'ft-flow/space-after-type-colon': 'off',
        'ft-flow/generic-spacing': 'off',
        'ft-flow/no-types-missing-file-annotation': 'off',
        // TypeScript checks the names, and ESLint does not know the types.
        'no-undef': 'off',
      },
    },
    // The guardrails: rules for the faults that this repository has had. Each
    // one is in tools/eslint/rules, and tools/guardrails/ledger.jsonl names the
    // faults. `benchmarks/agentic` is frozen, so they do not apply there.
    {
      // Flow and tools/pms/check-types.mjs check the names here, and ESLint
      // does not know the type parameters of Flow.
      files: ['packages/compiler/src/**'],
      rules: { 'no-undef': 'off' },
    },
    {
      files: ['packages/**', 'tools/**', 'tests/**'],
      rules: {
        'no-irregular-whitespace': [2, { skipStrings: false }],
        'no-restricted-syntax': [2, ...RESTRICTED],
        'pms-main-guard': 2,
        'pms-no-parent-prefix': 2,
        'pms-open-then-try': 2,
        'pms-ready-last': 2,
      },
    },
    {
      // The recorded evidence is bound to the digest of this checker, so it
      // changes only together with a new run. `__ce` is set in the page.
      files: ['tests/core-evolution/check-references.mjs'],
      globals: { __ce: 'readonly' },
      rules: { 'pms-main-guard': 0 },
    },
    {
      // HARNESS_FILES of tools/baselines/budgets.mjs: the frozen measurements
      // hold the digest of these files, and the gate refuses another one.
      files: ['tools/baselines/{lib,measure,sample,summarize,workloads}.mjs'],
      rules: { 'pms-main-guard': 0 },
    },
    {
      files: ['packages/*/src/**', 'packages/*/bin/**'],
      rules: {
        'no-restricted-syntax': [2, ...RESTRICTED, ...RESTRICTED_IN_SOURCES],
      },
    },
    {
      // What an agent calls directly: each refusal needs a code.
      files: [
        'packages/compiler/src/api/**',
        'packages/{rsbuild,vite}/src/**',
        'packages/next/src/{cli,coordinator,index,supervisor}.js',
      ],
      rules: {
        'no-restricted-syntax': [
          2,
          ...RESTRICTED,
          ...RESTRICTED_IN_SOURCES,
          ...RESTRICTED_IN_ENTRIES,
        ],
      },
    },
    {
      files: [
        '**/__tests__/**',
        '**/*.test.mjs',
        'packages/*/test/**',
        'tests/**',
      ],
      excludedFiles: ['benchmarks/**'],
      rules: {
        'pms-no-elapsed-assertion': 2,
        'pms-rejection-matcher': 2,
      },
    },
    {
      files: ['packages/{next,rsbuild,vite}/test/**'],
      rules: { 'pms-no-async-write': 2 },
    },
  ],
  globals: {
    AggregateError: 'readonly',
    Atomics: 'readonly',
    BigInt: 'readonly',
    CSSLayerBlockRule: 'readonly',
    FinalizationRegistry: 'readonly',
    SharedArrayBuffer: 'readonly',
    WeakRef: 'readonly',
    globalThis: 'readonly',
    $Call: 'readonly',
    $Diff: 'readonly',
    $ElementType: 'readonly',
    $Exact: 'readonly',
    $FlowFixMe: 'readonly',
    $Keys: 'readonly',
    $NonMaybeType: 'readonly',
    $ObjMap: 'readonly',
    $ObjMapConst: 'readonly',
    $ObjMapi: 'readonly',
    $PropertyType: 'readonly',
    $ReactOnly: 'readonly',
    $ReactOnlyArray: 'readonly',
    $ReadOnlyMap: 'readonly',
    $ReadOnlySet: 'readonly',
    $ReadOnly: 'readonly',
    $ReadOnlyArray: 'readonly',
    $Rest: 'readonly',
    $TupleMap: 'readonly',
    $Values: 'readonly',
    Partial: 'readonly',
  },
  rules: {
    'headers/header-format': [
      'error',
      {
        source: 'file',
        path: path.join(__dirname, './tools/eslint/copyright-header.txt'),
      },
    ],
    camelcase: 0,
    'constructor-super': 2,
    'default-case': [2, { commentPattern: '^no default$' }],
    eqeqeq: [2, 'allow-null'],
    'handle-callback-err': [2, '^(err|error)$'],
    'new-cap': [2, { newIsCap: true, capIsNew: false }],
    'no-alert': 1,
    'no-array-constructor': 2,
    'no-caller': 2,
    'no-case-declarations': 2,
    'no-class-assign': 2,
    'no-cond-assign': 2,
    'no-const-assign': 2,
    'no-control-regex': 2,
    'no-debugger': 2,
    'no-delete-var': 2,
    'no-dupe-args': 2,
    'no-dupe-class-members': 2,
    'no-dupe-keys': 2,
    'no-duplicate-case': 2,
    'no-empty-character-class': 2,
    'no-empty-pattern': 2,
    'no-eval': 2,
    'no-ex-assign': 2,
    'no-extend-native': 2,
    'no-extra-bind': 2,
    'no-extra-boolean-cast': 2,
    'no-fallthrough': 2,
    'no-floating-decimal': 2,
    'no-func-assign': 2,
    'no-implied-eval': 2,
    'no-inner-declarations': [2, 'functions'],
    'no-invalid-regexp': 2,
    'no-irregular-whitespace': 2,
    'no-iterator': 2,
    'no-label-var': 2,
    'no-labels': [2, { allowLoop: false, allowSwitch: false }],
    'no-lone-blocks': 2,
    'no-loop-func': 2,
    'no-multi-str': 2,
    'no-native-reassign': 2,
    'no-negated-in-lhs': 2,
    'no-new': 2,
    'no-new-func': 2,
    'no-new-object': 2,
    'no-new-require': 2,
    'no-new-symbol': 2,
    'no-new-wrappers': 2,
    'no-obj-calls': 2,
    'no-octal': 2,
    'no-octal-escape': 2,
    'no-path-concat': 2,
    'no-proto': 2,
    'no-redeclare': 2,
    'no-regex-spaces': 2,
    'no-return-assign': [2, 'except-parens'],
    'no-script-url': 2,
    'no-self-assign': 2,
    'no-self-compare': 2,
    'no-sequences': 2,
    'no-shadow-restricted-names': 2,
    'no-sparse-arrays': 2,
    'no-this-before-super': 2,
    'no-throw-literal': 2,
    'no-undef': [2, { typeof: true }],
    'no-undef-init': 2,
    'no-unexpected-multiline': 2,
    'no-unmodified-loop-condition': 2,
    'no-unneeded-ternary': [2, { defaultAssignment: false }],
    'no-unreachable': 0,
    'no-unsafe-finally': 2,
    'no-unused-vars': [
      2,
      { vars: 'all', argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
    ],
    'no-useless-call': 2,
    'no-useless-computed-key': 2,
    'no-useless-concat': 2,
    'no-useless-constructor': 2,
    'no-useless-escape': 2,
    'no-var': 2,
    'no-with': 2,
    'prefer-const': 2,
    'prefer-rest-params': 2,
    quotes: [2, 'single', 'avoid-escape'],
    radix: 2,
    'use-isnan': 2,
    'valid-typeof': 2,
    yoda: [2, 'never'],

    // flow
    'ft-flow/space-after-type-colon': [2, 'always', { allowLineBreak: true }],
    'ft-flow/generic-spacing': 0,

    // react
    'react/display-name': 0,
    'react/jsx-no-bind': 0,
    'react/jsx-no-duplicate-props': 2,
    'react/jsx-no-undef': 2,
    'react/jsx-pascal-case': 2,
    'react/jsx-sort-props': 2,
    'react/jsx-uses-react': 2,
    'react/jsx-uses-vars': 2,
    'react/no-did-mount-set-state': 0,
    'react/no-did-update-set-state': 2,
    'react/no-direct-mutation-state': 2,
    'react/no-multi-comp': 0,
    'react/no-string-refs': 2,
    'react/no-unknown-property': 2,
    'react/prefer-es6-class': 2,
    'react/prop-types': 0,
    'react/react-in-jsx-scope': 0,
    'react/self-closing-comp': 2,
    'react/sort-comp': 0,
    'react/sort-prop-types': 2,
    'react/wrap-multilines': 0,
  },
};
