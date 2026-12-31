/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const babel = require('@babel/core');
const {
  DEFAULT_BROWSER,
  STDERR_LIMIT,
  browserExecutable,
  nextBrowserExecutable,
  isCI,
  browserPin,
  expectedBrowser,
  readBrowserIdentity,
  qualifyBrowser,
  boundedTail,
} = require('../browser');

const ROOT = path.resolve(__dirname, '../../..');
const EXPECTED = { product: 'Google Chrome', version: '155.0.8059.84' };

let scratch;
beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-browser-test-'));
});
afterEach(() => fs.rmSync(scratch, { recursive: true, force: true }));

function fakeBrowser(body, name = 'browser') {
  const file = path.join(scratch, name);
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return file;
}

function qualify(executable, env, warnings = []) {
  return qualifyBrowser({
    env,
    executable,
    expected: EXPECTED,
    warn: (message) => warnings.push(message),
  });
}

test('one default browser, overridden by PMS_CHROMIUM and, for Next, PMS_NEXT_CHROMIUM', () => {
  expect(DEFAULT_BROWSER).toBe('/opt/google/chrome/chrome');
  expect(browserExecutable({})).toBe(DEFAULT_BROWSER);
  expect(browserExecutable({ PMS_CHROMIUM: '' })).toBe(DEFAULT_BROWSER);
  expect(browserExecutable({ PMS_CHROMIUM: '/x/chrome' })).toBe('/x/chrome');
  expect(nextBrowserExecutable({})).toBe(DEFAULT_BROWSER);
  expect(nextBrowserExecutable({ PMS_CHROMIUM: '/x/chrome' })).toBe(
    '/x/chrome',
  );
  expect(
    nextBrowserExecutable({
      PMS_CHROMIUM: '/x/chrome',
      PMS_NEXT_CHROMIUM: '/x/next',
    }),
  ).toBe('/x/next');
  // The semantic oracle, Next and Rsbuild harnesses read the same helper.
  expect(browserExecutable({ PMS_NEXT_CHROMIUM: '/x/next' })).toBe(
    DEFAULT_BROWSER,
  );
});

test('CI is detected from a set, non-false CI variable', () => {
  expect(isCI({})).toBe(false);
  for (const value of ['', '0', 'false'])
    expect(isCI({ CI: value })).toBe(false);
  for (const value of ['true', '1', 'yes'])
    expect(isCI({ CI: value })).toBe(true);
});

test('the committed CI identity names a product and a full four-part version', () => {
  const expected = expectedBrowser();
  expect(Object.keys(expected)).toEqual(['product', 'version']);
  expect(expected.product).toMatch(/\S/);
  expect(expected.version).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
  expect(
    Object.keys(
      JSON.parse(fs.readFileSync(require.resolve('../ci-browser.json'))),
    ),
  ).toEqual(['product', 'version']);
});

test('the identity is read from the binary, not from the environment', () => {
  const chrome = fakeBrowser('echo "Google Chrome 155.0.8059.84 "');
  expect(readBrowserIdentity(chrome)).toEqual({
    executable: chrome,
    product: 'Google Chrome',
    version: '155.0.8059.84',
  });
  const chromium = fakeBrowser(
    'echo "Chromium 148.0.7778.96 snap"',
    'chromium',
  );
  expect(readBrowserIdentity(chromium)).toMatchObject({
    product: 'Chromium',
    version: '148.0.7778.96',
  });
  const failing = fakeBrowser('echo "Google Chrome 1.2.3.4"; exit 3', 'fail');
  expect(() => readBrowserIdentity(failing)).toThrow(
    /BROWSER_IDENTITY_UNAVAILABLE: .*exited 3/,
  );
  const unparsable = fakeBrowser('echo "no version here"', 'odd');
  expect(() => readBrowserIdentity(unparsable)).toThrow(
    /BROWSER_IDENTITY_UNAVAILABLE/,
  );
  expect(() => readBrowserIdentity(path.join(scratch, 'missing'))).toThrow(
    /BROWSER_IDENTITY_UNAVAILABLE: .*failed: .*ENOENT/,
  );
});

test('the expected browser passes silently, in CI and locally', () => {
  const chrome = fakeBrowser('echo "Google Chrome 155.0.8059.84"');
  for (const env of [{ CI: 'true' }, {}]) {
    const warnings = [];
    expect(qualify(chrome, env, warnings)).toEqual({
      executable: chrome,
      product: 'Google Chrome',
      version: '155.0.8059.84',
      expected: EXPECTED,
      pin: 'tools/pms/ci-browser.json',
      matchesExpected: true,
    });
    expect(warnings).toEqual([]);
  }
});

test('an unexpected version or product fails in CI and only warns locally', () => {
  for (const output of [
    'Google Chrome 155.0.8059.85',
    'Google Chrome 156.0.8059.84',
    'Chromium 155.0.8059.84',
  ]) {
    const browser = fakeBrowser(`echo "${output}"`);
    let error;
    try {
      qualify(browser, { CI: 'true' });
    } catch (caught) {
      error = caught;
    }
    expect(error?.message).toMatch(/^BROWSER_VERSION_UNEXPECTED: /);
    expect(error.message).toContain(output);
    expect(error.message).toContain('Google Chrome 155.0.8059.84');
    // The message says how to accept a deliberate upgrade.
    expect(error.message).toContain('tools/pms/ci-browser.json');
    expect(error.message).toContain(`${browser} --version`);

    const warnings = [];
    expect(qualify(browser, {}, warnings)).toMatchObject({
      executable: browser,
      matchesExpected: false,
    });
    expect(warnings).toEqual([error.message]);
  }
});

test('PMS_BROWSER_PIN names a committed pin, or the CI pin applies', () => {
  const ALPHA1 = 'benchmarks/core-evolution/epochs/alpha1/browser.v1.json';
  expect(browserPin({})).toBe('tools/pms/ci-browser.json');
  expect(browserPin({ PMS_BROWSER_PIN: '' })).toBe('tools/pms/ci-browser.json');
  expect(browserPin({ PMS_BROWSER_PIN: ALPHA1 })).toBe(ALPHA1);
  expect(browserPin({ PMS_BROWSER_PIN: path.join(ROOT, ALPHA1) })).toBe(ALPHA1);
  expect(expectedBrowser(ALPHA1)).toEqual({
    product: 'Google Chrome for Testing',
    version: '148.0.7778.96',
  });
});

test('a pin is contained by its canonical path, through any symlink', () => {
  // A scratch repository: outside.json is a valid pin outside of it.
  const repo = path.join(scratch, 'repo');
  const outside = path.join(scratch, 'outside');
  fs.mkdirSync(path.join(repo, 'pins'), { recursive: true });
  fs.mkdirSync(path.join(repo, '..pins'));
  fs.mkdirSync(outside);
  const pin = (product) =>
    JSON.stringify({ product, version: '1.2.3.4' }) + '\n';
  fs.writeFileSync(path.join(outside, 'pin.json'), pin('Outside'));
  fs.writeFileSync(path.join(repo, 'pins/pin.json'), pin('Inside'));
  fs.writeFileSync(path.join(repo, '..pins/pin.json'), pin('Dotted'));
  fs.symlinkSync(
    path.join(outside, 'pin.json'),
    path.join(repo, 'pins/file-out.json'),
  );
  fs.symlinkSync(outside, path.join(repo, 'dir-out'));
  fs.symlinkSync(
    path.join(repo, 'pins/pin.json'),
    path.join(repo, 'pins/inward.json'),
  );
  const linkedRepo = path.join(scratch, 'linked-repo');
  fs.symlinkSync(repo, linkedRepo);

  for (const root of [repo, linkedRepo]) {
    const rejected = [
      // Lexical escapes.
      path.join(outside, 'pin.json'),
      path.relative(root, path.join(outside, 'pin.json')),
      'pins/../../outside/pin.json',
      // A symlinked file and a symlinked parent directory pointing out.
      'pins/file-out.json',
      'dir-out/pin.json',
      path.join(root, 'pins/file-out.json'),
    ];
    for (const value of rejected) {
      expect(() => browserPin({ PMS_BROWSER_PIN: value }, root)).toThrow(
        /^BROWSER_PIN_OUTSIDE_REPOSITORY: /,
      );
      expect(() => expectedBrowser(value, root)).toThrow(
        /^BROWSER_PIN_OUTSIDE_REPOSITORY: /,
      );
    }
    // In-repository pins, including one reached by a symlink pointing in, a
    // name that begins with `..`, and a path through the symlinked root.
    for (const [value, relative, product] of [
      ['pins/pin.json', 'pins/pin.json', 'Inside'],
      ['pins/inward.json', 'pins/pin.json', 'Inside'],
      [path.join(linkedRepo, 'pins/pin.json'), 'pins/pin.json', 'Inside'],
      ['..pins/pin.json', '..pins/pin.json', 'Dotted'],
    ]) {
      expect(browserPin({ PMS_BROWSER_PIN: value }, root)).toBe(relative);
      expect(expectedBrowser(value, root)).toEqual({
        product,
        version: '1.2.3.4',
      });
    }
    expect(() =>
      browserPin({ PMS_BROWSER_PIN: 'pins/missing.json' }, root),
    ).toThrow(/^BROWSER_PIN_UNAVAILABLE: pins\/missing\.json: .*ENOENT/);
  }
});

test('a symlinked pin inside this repository cannot load an external identity', () => {
  // End to end through qualifyBrowser, as the harnesses call it, in CI and
  // locally. The link lives in an ignored test-support directory.
  const support = path.join(ROOT, '.pms-test-support');
  fs.mkdirSync(support, { recursive: true });
  const links = fs.mkdtempSync(path.join(support, 'browser-pin-'));
  try {
    const external = path.join(scratch, 'external.json');
    fs.writeFileSync(
      external,
      JSON.stringify({ product: 'Google Chrome', version: '155.0.8059.84' }),
    );
    fs.symlinkSync(external, path.join(links, 'file.json'));
    fs.symlinkSync(scratch, path.join(links, 'dir'));
    const chrome = fakeBrowser('echo "Google Chrome 155.0.8059.84"', 'ci');
    for (const link of ['file.json', 'dir/external.json'])
      for (const env of [{}, { CI: '1' }])
        expect(() =>
          qualifyBrowser({
            env: {
              ...env,
              PMS_BROWSER_PIN: path.relative(ROOT, path.join(links, link)),
            },
            executable: chrome,
            warn: () => {},
          }),
        ).toThrow(/^BROWSER_PIN_OUTSIDE_REPOSITORY: /);
  } finally {
    fs.rmSync(links, { recursive: true, force: true });
  }
});

test('a named pin is enforced locally and recorded in the identity', () => {
  const ALPHA1 = 'benchmarks/core-evolution/epochs/alpha1/browser.v1.json';
  const env = { PMS_BROWSER_PIN: ALPHA1 };
  const pinned = fakeBrowser(
    'echo "Google Chrome for Testing 148.0.7778.96 "',
    'pinned',
  );
  const warnings = [];
  const identity = qualifyBrowser({
    env,
    executable: pinned,
    warn: (message) => warnings.push(message),
  });
  expect(identity).toEqual({
    executable: pinned,
    product: 'Google Chrome for Testing',
    version: '148.0.7778.96',
    expected: {
      product: 'Google Chrome for Testing',
      version: '148.0.7778.96',
    },
    pin: ALPHA1,
    matchesExpected: true,
  });
  expect(warnings).toEqual([]);
  // Another version, another product, or the CI browser itself all fail
  // without CI being set.
  for (const [index, output] of [
    'Google Chrome for Testing 148.0.7778.97',
    'Chromium 148.0.7778.96',
    'Google Chrome 155.0.8059.84',
  ].entries()) {
    const other = fakeBrowser(`echo "${output}"`, `other-${index}`);
    expect(() =>
      qualifyBrowser({ env, executable: other, warn: () => {} }),
    ).toThrow(
      new RegExp(
        `^BROWSER_VERSION_UNEXPECTED: .*${output}; ${ALPHA1} pins Google Chrome for Testing 148\\.0\\.7778\\.96`,
      ),
    );
  }
  expect(() =>
    qualifyBrowser({
      env,
      executable: path.join(scratch, 'missing'),
      warn: () => {},
    }),
  ).toThrow(/BROWSER_IDENTITY_UNAVAILABLE/);
  // The harnesses read the pin from the environment they run in.
  const previous = process.env.PMS_BROWSER_PIN;
  process.env.PMS_BROWSER_PIN = ALPHA1;
  try {
    expect(qualifyBrowser({ executable: pinned })).toMatchObject({
      pin: ALPHA1,
      matchesExpected: true,
    });
  } finally {
    if (previous === undefined) delete process.env.PMS_BROWSER_PIN;
    else process.env.PMS_BROWSER_PIN = previous;
  }
});

test('the alpha1 browser pin names the archived engine of the frozen manifest', () => {
  const pin = JSON.parse(
    fs.readFileSync(
      path.join(
        ROOT,
        'benchmarks/core-evolution/epochs/alpha1/browser.v1.json',
      ),
      'utf8',
    ),
  );
  const manifest = JSON.parse(
    fs.readFileSync(
      path.join(
        ROOT,
        'benchmarks/core-evolution/epochs/alpha1/manifest.v1.json',
      ),
      'utf8',
    ),
  );
  const engine = manifest.engines.find((item) => item.name === pin.engine);
  expect(pin.epoch).toBe(manifest.epoch);
  expect(engine).toBeDefined();
  expect(pin.version).toBe(engine.browserVersion);
  expect(pin.executable.startsWith(engine.path + '/')).toBe(true);
  expect(pin.product).toMatch(/\S/);
});

test('an unreadable browser identity fails in CI and is recorded locally', () => {
  const missing = path.join(scratch, 'missing');
  expect(() => qualify(missing, { CI: '1' })).toThrow(
    /BROWSER_IDENTITY_UNAVAILABLE/,
  );
  const warnings = [];
  const identity = qualify(missing, {}, warnings);
  expect(identity).toMatchObject({
    executable: missing,
    product: null,
    version: null,
    matchesExpected: false,
  });
  expect(identity.error).toMatch(/BROWSER_IDENTITY_UNAVAILABLE/);
  expect(warnings).toEqual([identity.error]);
});

test('stderr keeps at least 64 KiB and marks every truncation', () => {
  expect(STDERR_LIMIT).toBeGreaterThanOrEqual(64 * 1024);
  const short = 'x'.repeat(STDERR_LIMIT);
  expect(boundedTail(short)).toBe(short);
  expect(boundedTail('')).toBe('');
  const long = 'head-' + 'y'.repeat(STDERR_LIMIT) + '-tail';
  const kept = boundedTail(long);
  expect(kept).toBe(
    `[truncated: kept the last ${STDERR_LIMIT} of ${long.length} characters]\n` +
      long.slice(-STDERR_LIMIT),
  );
  expect(kept).toContain('-tail');
  expect(kept).not.toContain('head-');
});

test('a semantic browser crash reports its executable and bounded stderr', () => {
  const {
    observeBrowser,
  } = require('../../../tests/semantic/harness/browser-adapter');
  const total = STDERR_LIMIT + 1000;
  const crashing = fakeBrowser(
    `node -e "process.stderr.write('a'.repeat(${total - 9}) + 'CRASH-END')"; exit 7`,
  );
  const spec = {
    observe: { browser: { hydration: false, properties: ['color'] } },
  };
  const previous = process.env.PMS_CHROMIUM;
  process.env.PMS_CHROMIUM = crashing;
  let error;
  try {
    observeBrowser(scratch, scratch, spec, { result: { className: '' } }, '');
  } catch (caught) {
    error = caught;
  } finally {
    if (previous === undefined) delete process.env.PMS_CHROMIUM;
    else process.env.PMS_CHROMIUM = previous;
  }
  expect(error?.message).toContain(
    `Semantic browser execution failed (${crashing}, exit 7): `,
  );
  expect(error.message).toContain(
    `[truncated: kept the last ${STDERR_LIMIT} of ${total} characters]`,
  );
  expect(error.message).toMatch(/CRASH-END$/);
});

test('a semantic case whose lane fails to execute still writes its failure report', () => {
  const { runCase } = require('../../../tests/semantic/harness/run-case');
  const spec = {
    id: 'unregistered.case',
    area: 'browser',
    status: 'MUST_PRESERVE',
    freshApplicable: true,
    incrementalApplicable: false,
    revisions: [],
  };
  expect(() => runCase(spec, scratch)).toThrow(/failed to execute/);
  const report = JSON.parse(
    fs.readFileSync(path.join(scratch, 'cases/unregistered.case.json'), 'utf8'),
  );
  expect(report).toMatchObject({
    id: 'unregistered.case',
    area: 'browser',
    status: 'MUST_PRESERVE',
    classificationVerified: false,
  });
  expect(report.failure).toContain('Missing semantic case unregistered.case');
});

test('no harness resolves the browser outside the shared helper', () => {
  // Class-level: a second default or a local fallback must not reappear.
  const tracked = execFileSync(
    'git',
    ['ls-files', '--', 'tools', 'tests/semantic', 'verify-pms.sh'],
    { cwd: ROOT, encoding: 'utf8' },
  )
    .split('\n')
    .filter((file) => /\.(c?js|mjs|sh)$/.test(file));
  const allowed = new Set([
    'tools/pms/browser.js',
    'tools/pms/__tests__/browser-test.js',
    // The frozen Alpha 1 epoch records the defaults Alpha 1 shipped with.
    'tools/baselines/archive.mjs',
  ]);
  const offenders = [];
  for (const file of tracked) {
    if (allowed.has(file)) continue;
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    if (
      /PMS_(NEXT_)?CHROMIUM\s*(\?\?|\|\|)/.test(text) ||
      /['"`](\/usr\/local\/bin\/chromium|\/opt\/google\/chrome\/chrome|chromium|google-chrome)['"`]/.test(
        text,
      )
    )
      offenders.push(file);
  }
  expect(offenders).toEqual([]);
});

// --- The browser sandbox stays on ---
//
// Two rules, over every tracked script, workflow, Dockerfile and package.json:
//   - no text passes a Chrome switch that turns the sandbox off, in whole or in
//     part, and none drops a launcher's default arguments;
//   - every browser launch states its sandbox in options a parser can read.
// Chrome keeps its sandbox unless a switch turns it off. Playwright passes
// `--no-sandbox` itself unless `chromiumSandbox: true` is passed, so a launch
// is held to Playwright's rule unless its launcher is named as Puppeteer.

const SANDBOX_SWITCH =
  /--(?:no-sandbox|no-zygote|single-process|disable-[a-z-]*sandbox[a-z-]*)/g;
const DEFAULT_ARGS_DROPPED = /ignore(?:All)?DefaultArgs/g;
// The Playwright option, where no parser reads it (shell, YAML, JSON).
const UNPARSED_OPTION = /chromiumSandbox/g;

const SCRIPT = /\.(?:[cm]?jsx?|[cm]?tsx?)$/;
const TRACKED_CODE =
  /(?:\.(?:[cm]?jsx?|[cm]?tsx?|py|sh|ya?ml|toml)|(?:^|\/)(?:Dockerfile|package\.json))$/;

function sandboxOffText(file, text) {
  const patterns = [SANDBOX_SWITCH, DEFAULT_ARGS_DROPPED];
  if (!SCRIPT.test(file)) patterns.push(UNPARSED_OPTION);
  return patterns.flatMap((pattern) => text.match(pattern) ?? []);
}

// The launch methods of Playwright and Puppeteer, with the position of their
// options argument.
const LAUNCH_METHODS = {
  launch: 0,
  launchServer: 0,
  launchPersistentContext: 1,
};
// The repository's one function that forwards options to a launcher: a call to
// it is a launch, with the launcher first and the options at this position.
const LAUNCH_FORWARDERS = { launchWithNextBrowserProfile: 2 };
// Calls of a method with a launcher's name that are not a library's launch,
// by their exact source.
const NOT_A_LIBRARY_LAUNCH = {
  // The forwarder itself: it adds the profile to the options it was given.
  'tools/pms/next-browser-profile.js': [
    'launcher.launch({ ...options, userDataDir: profile.userDataDir })',
  ],
  // BrowserProbe's own method, which launches through the forwarder.
  'tools/pms/qualify-next-semantic-dev.mjs': [
    'this.browser.launch()',
    'browser.launch()',
  ],
};

// The name a key, a member or an array element states literally, or null.
function literalName(node, computed) {
  if (node == null) return null;
  if (!computed && node.type === 'Identifier') return node.name;
  if (node.type === 'StringLiteral') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0)
    return node.quasis[0].value.cooked;
  return null;
}

function isSandboxOn(property) {
  return (
    property.type === 'ObjectProperty' &&
    literalName(property.key, property.computed) === 'chromiumSandbox' &&
    property.value.type === 'BooleanLiteral' &&
    property.value.value === true
  );
}

function walk(node, parent, visit) {
  visit(node, parent);
  for (const key of babel.types.VISITOR_KEYS[node.type] ?? []) {
    for (const child of [node[key]].flat())
      if (child != null) walk(child, node, visit);
  }
}

// Reads every browser launch of a script. Returns the launches it judged, the
// calls it excused as NOT_A_LIBRARY_LAUNCH, and what is wrong.
function readLaunches(file, source) {
  const launches = [];
  const excused = [];
  const findings = [];
  const report = (node, problem) =>
    findings.push(`${file}:${node.loc.start.line}: ${problem}`);
  const text = (node) => source.slice(node.start, node.end);
  const typed = /\.[cm]?tsx?$/.test(file);
  let ast;
  try {
    ast = babel.parseSync(source, {
      babelrc: false,
      configFile: false,
      sourceType: /\.m[jt]s$/.test(file) ? 'module' : 'unambiguous',
      parserOpts: {
        allowReturnOutsideFunction: true,
        allowAwaitOutsideFunction: true,
        plugins: typed
          ? ['typescript', ...(file.endsWith('x') ? ['jsx'] : [])]
          : ['jsx', 'flow'],
      },
    });
  } catch (error) {
    return {
      launches,
      excused,
      findings: [`${file}: cannot be parsed: ${error.message}`],
    };
  }

  function judge(call, launcher, optionsIndex) {
    const library =
      launcher?.type === 'ObjectExpression'
        ? 'test double'
        : launcher != null && /puppeteer/i.test(text(launcher))
          ? 'puppeteer'
          : 'playwright';
    launches.push(`${file}: ${library} ${text(call.callee)}`);
    if (
      call.arguments
        .slice(0, optionsIndex + 1)
        .some((argument) => argument.type === 'SpreadElement')
    )
      return report(call, 'the arguments are spread');
    const options = call.arguments[optionsIndex];
    if (options == null) {
      if (library === 'playwright')
        report(
          call,
          'no options: Playwright turns the sandbox off unless `chromiumSandbox: true` is passed',
        );
      return;
    }
    if (options.type !== 'ObjectExpression')
      return report(call, 'the options are not an object literal');
    for (const property of options.properties) {
      if (property.type === 'SpreadElement') {
        report(property, 'the options spread another object');
        continue;
      }
      const name = literalName(property.key, property.computed);
      if (name == null && property.computed)
        report(property, 'the options have a computed key');
      if (name !== 'args') continue;
      if (
        property.type !== 'ObjectProperty' ||
        property.value.type !== 'ArrayExpression'
      ) {
        report(property, '`args` is not an array literal');
        continue;
      }
      for (const element of property.value.elements) {
        const argument = literalName(element, true);
        if (argument == null)
          report(
            property,
            '`args` has an element that is not a string literal',
          );
        else
          for (const off of argument.match(SANDBOX_SWITCH) ?? [])
            report(property, `\`args\` passes ${off}`);
      }
    }
    if (library === 'playwright' && !options.properties.some(isSandboxOn))
      report(call, 'the options have no literal `chromiumSandbox: true`');
  }

  walk(ast.program, null, (node, parent) => {
    const isCall =
      node.type === 'CallExpression' || node.type === 'OptionalCallExpression';
    const isMember =
      node.type === 'MemberExpression' ||
      node.type === 'OptionalMemberExpression';
    const name = isMember ? literalName(node.property, node.computed) : null;
    if (isMember && Object.hasOwn(LAUNCH_METHODS, name)) {
      const called =
        (parent.type === 'CallExpression' ||
          parent.type === 'OptionalCallExpression') &&
        parent.callee === node;
      if (!called) {
        // `typeof launcher.launch` launches nothing.
        if (parent.type !== 'UnaryExpression' || parent.operator !== 'typeof')
          report(
            node,
            `\`${text(node)}\` is not called in place, so its options cannot be read`,
          );
      } else if ((NOT_A_LIBRARY_LAUNCH[file] ?? []).includes(text(parent)))
        excused.push(`${file}: ${text(parent)}`);
      else judge(parent, node.object, LAUNCH_METHODS[name]);
    }
    if (isCall) {
      const callee =
        node.callee.type === 'MemberExpression' ||
        node.callee.type === 'OptionalMemberExpression'
          ? literalName(node.callee.property, node.callee.computed)
          : literalName(node.callee, false);
      if (Object.hasOwn(LAUNCH_FORWARDERS, callee))
        judge(node, node.arguments[0], LAUNCH_FORWARDERS[callee]);
    }
    if (node.type === 'ObjectPattern')
      for (const property of node.properties)
        if (
          property.type === 'ObjectProperty' &&
          Object.hasOwn(
            LAUNCH_METHODS,
            literalName(property.key, property.computed),
          )
        )
          report(
            property,
            'a launch method is destructured, so its options cannot be read',
          );
    // The option, wherever it is written, is the literal `true` or a finding.
    if (isMember && name === 'chromiumSandbox')
      report(node, '`chromiumSandbox` is set outside an object literal');
    if (
      (node.type === 'ObjectProperty' || node.type === 'ObjectMethod') &&
      parent.type === 'ObjectExpression' &&
      literalName(node.key, node.computed) === 'chromiumSandbox' &&
      !isSandboxOn(node)
    )
      report(node, '`chromiumSandbox` is not the literal `true`');
  });
  return { launches, excused, findings };
}

test('the text scan recognizes each switch that turns the sandbox off', () => {
  for (const [source, found] of [
    ["args: ['--no-sandbox']", ['--no-sandbox']],
    ['chrome --disable-setuid-sandbox', ['--disable-setuid-sandbox']],
    ['--disable-seccomp-filter-sandbox', ['--disable-seccomp-filter-sandbox']],
    ['"--disable-namespace-sandbox"', ['--disable-namespace-sandbox']],
    ['--disable-gpu-sandbox', ['--disable-gpu-sandbox']],
    [
      "args: ['--no-zygote', '--single-process']",
      ['--no-zygote', '--single-process'],
    ],
    ["ignoreDefaultArgs: ['--enable-automation']", ['ignoreDefaultArgs']],
    ['ignoreAllDefaultArgs: true', ['ignoreAllDefaultArgs']],
  ])
    for (const file of ['run.sh', 'launch.mjs'])
      expect([source, sandboxOffText(file, source)]).toEqual([source, found]);
  for (const source of [
    "args: ['--disable-dev-shm-usage', '--disable-gpu', '--headless']",
    '--dangerously-bypass-approvals-and-sandbox',
  ])
    expect([source, sandboxOffText('run.sh', source)]).toEqual([source, []]);
  // Outside a script no parser reads the Playwright option: naming it fails.
  expect(sandboxOffText('ci.yml', 'chromiumSandbox: true')).toEqual([
    'chromiumSandbox',
  ]);
  expect(sandboxOffText('launch.mjs', 'chromiumSandbox: true')).toEqual([]);
});

test('a Playwright launch must pass a literal chromiumSandbox: true', () => {
  const judged = (launch) =>
    readLaunches(
      'case.mjs',
      `import { chromium } from 'playwright-core';\n${launch}\n`,
    ).findings.map((finding) => finding.replace(/^case\.mjs:\d+: /, ''));
  const missing = 'the options have no literal `chromiumSandbox: true`';
  const notTrue = '`chromiumSandbox` is not the literal `true`';

  for (const launch of [
    'await chromium.launch({ chromiumSandbox: true });',
    // The literal on its own line, a quoted key, other options around it.
    'await chromium.launch({\n  chromiumSandbox:\n    true,\n});',
    "await chromium.launch({ headless: true, 'chromiumSandbox': true });",
    "await chromium.launch({ chromiumSandbox: true, args: ['--disable-gpu'] });",
    'await chromium.launchServer({ chromiumSandbox: true });',
    'await chromium.launchPersistentContext(dir, { chromiumSandbox: true });',
    'await chromium?.launch({ chromiumSandbox: true });',
  ])
    expect([launch, judged(launch)]).toEqual([launch, []]);

  for (const [launch, findings] of [
    [
      'await chromium.launch();',
      [
        'no options: Playwright turns the sandbox off unless `chromiumSandbox: true` is passed',
      ],
    ],
    ['await chromium.launch({});', [missing]],
    ['await chromium.launch({ headless: true });', [missing]],
    ['await chromium.launch({ chromiumSandbox: false });', [missing, notTrue]],
    [
      'await chromium.launch({ chromiumSandbox: true && false });',
      [missing, notTrue],
    ],
    ['await chromium.launch({ chromiumSandbox: !0 });', [missing, notTrue]],
    ['await chromium.launch({ chromiumSandbox });', [missing, notTrue]],
    [
      'await chromium.launch({ chromiumSandbox: process.env.SANDBOX });',
      [missing, notTrue],
    ],
    // A later key wins: every one must be the literal.
    [
      'await chromium.launch({ chromiumSandbox: true, chromiumSandbox: false });',
      [notTrue],
    ],
    [
      "await chromium.launch({ chromiumSandbox: true, ['chromium' + 'Sandbox']: false });",
      ['the options have a computed key'],
    ],
    [
      'await chromium.launch({ chromiumSandbox: true, ...rest });',
      ['the options spread another object'],
    ],
    [
      'await chromium.launch(options);',
      ['the options are not an object literal'],
    ],
    ['await chromium.launch(...parameters);', ['the arguments are spread']],
    [
      "await chromium.launch({ chromiumSandbox: true, args: ['--no-sandbox'] });",
      ['`args` passes --no-sandbox'],
    ],
    [
      "await chromium.launch({ chromiumSandbox: true, args: [\n  '--disable-setuid-sandbox',\n] });",
      ['`args` passes --disable-setuid-sandbox'],
    ],
    [
      'await chromium.launch({ chromiumSandbox: true, args: [flag] });',
      ['`args` has an element that is not a string literal'],
    ],
    [
      "await chromium.launch({ chromiumSandbox: true, args: ['--no-' + 'sandbox'] });",
      ['`args` has an element that is not a string literal'],
    ],
    [
      'await chromium.launch({ chromiumSandbox: true, args });',
      ['`args` is not an array literal'],
    ],
    // The options of a persistent context are its second argument.
    [
      'await chromium.launchPersistentContext({ chromiumSandbox: true });',
      [
        'no options: Playwright turns the sandbox off unless `chromiumSandbox: true` is passed',
      ],
    ],
    ['await chromium.launchServer();', [expect.stringMatching(/^no options/)]],
    ["await chromium['launch']();", [expect.stringMatching(/^no options/)]],
    // A launch that is not called in place hides its options.
    [
      'await chromium.launch.call(chromium, { chromiumSandbox: true });',
      [
        '`chromium.launch` is not called in place, so its options cannot be read',
      ],
    ],
    [
      'const { launch } = chromium;',
      ['a launch method is destructured, so its options cannot be read'],
    ],
    [
      'options.chromiumSandbox = false;',
      ['`chromiumSandbox` is set outside an object literal'],
    ],
    ['const use = { chromiumSandbox: false };', [notTrue]],
  ])
    expect([launch, judged(launch)]).toEqual([launch, findings]);

  // A launcher that is not named as Puppeteer is held to the same rule.
  expect(
    readLaunches(
      'case.mjs',
      'export const start = (engine) => engine.launch();',
    ),
  ).toMatchObject({
    launches: ['case.mjs: playwright engine.launch'],
    findings: [expect.stringMatching(/^case\.mjs:1: no options/)],
  });
  expect(readLaunches('case.mjs', 'chromium.launch({').findings).toEqual([
    expect.stringMatching(/^case\.mjs: cannot be parsed: /),
  ]);
});

test('a Puppeteer launch must not pass a switch that turns the sandbox off', () => {
  const judged = (launch) =>
    readLaunches('case.mjs', `${launch}\n`).findings.map((finding) =>
      finding.replace(/^case\.mjs:\d+: /, ''),
    );
  for (const launch of [
    'await puppeteer.launch();',
    'await puppeteer.default.launch({ headless: true });',
    "await puppeteer.launch({ args: ['--disable-dev-shm-usage'] });",
    'await launchWithNextBrowserProfile(puppeteer.default, profile);',
    "await launchWithNextBrowserProfile(puppeteer.default, profile, {\n  args: ['--disable-dev-shm-usage'],\n});",
    // A launcher written in place is a test double.
    'await launchWithNextBrowserProfile({ async launch() {} }, profile, { headless: true });',
  ])
    expect([launch, judged(launch)]).toEqual([launch, []]);
  for (const [launch, findings] of [
    [
      "await puppeteer.launch({ args: ['--no-sandbox'] });",
      ['`args` passes --no-sandbox'],
    ],
    [
      "await puppeteer.launch({ args: [\n  '--disable-dev-shm-usage',\n  '--disable-setuid-sandbox',\n] });",
      ['`args` passes --disable-setuid-sandbox'],
    ],
    [
      'await puppeteer.launch({ args: [...flags] });',
      ['`args` has an element that is not a string literal'],
    ],
    [
      'await puppeteer.launch({ args: flags });',
      ['`args` is not an array literal'],
    ],
    [
      'await puppeteer.launch(options);',
      ['the options are not an object literal'],
    ],
    [
      'await puppeteer.launch({ ...options });',
      ['the options spread another object'],
    ],
    [
      "await launchWithNextBrowserProfile(puppeteer.default, profile, { args: ['--no-sandbox'] });",
      ['`args` passes --no-sandbox'],
    ],
    [
      'await launchWithNextBrowserProfile(puppeteer.default, profile, options);',
      ['the options are not an object literal'],
    ],
    // The forwarder gives no cover to a Playwright launcher.
    [
      'await launchWithNextBrowserProfile(chromium, profile, { headless: true });',
      ['the options have no literal `chromiumSandbox: true`'],
    ],
  ])
    expect([launch, judged(launch)]).toEqual([launch, findings]);
});

function trackedCode() {
  const tracked = execFileSync('git', ['ls-files'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\n')
    .filter((file) => TRACKED_CODE.test(file));
  expect(tracked.length).toBeGreaterThan(100);
  return tracked;
}

test('no tracked code passes a switch that turns the browser sandbox off', () => {
  // Class-level: tooling, launchers, scripts, workflows and package scripts.
  // Documents and recorded evidence are not code and are not scanned.
  const found = [];
  for (const file of trackedCode()) {
    // This suite quotes the forms it recognizes.
    if (file === 'tools/pms/__tests__/browser-test.js') continue;
    const lines = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n');
    lines.forEach((line, index) => {
      for (const match of sandboxOffText(file, line))
        found.push(`${file}:${index + 1}: ${match}`);
    });
  }
  // The one exception is the negative control of the CI sandbox check: a
  // browser on about:blank, launched without its seccomp filter to show that
  // the check rejects it. It must stay exactly one launch.
  expect(found.map((entry) => entry.replace(/:\d+:/, ':'))).toEqual([
    'tools/pms/ci-browser/sandbox-check.sh: --disable-seccomp-filter-sandbox',
  ]);
});

test('every tracked browser launch states its sandbox in options a parser can read', () => {
  const launches = [];
  const excused = [];
  const findings = [];
  for (const file of trackedCode()) {
    if (!SCRIPT.test(file)) continue;
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    // Only a script that names a launch or the option is parsed.
    if (!/launch|chromiumSandbox/i.test(source)) continue;
    const read = readLaunches(file, source);
    launches.push(...read.launches);
    excused.push(...read.excused);
    findings.push(...read.findings);
  }
  expect(findings).toEqual([]);
  // Every launch judged, so that a new one is a reviewed change and the scan
  // cannot pass by seeing nothing.
  expect(launches).toEqual([
    'tests/core-evolution/check-references.mjs: playwright chromium.launch',
    'tests/core-evolution/migration/accounting.mjs: playwright chromium.launch',
    'tests/core-evolution/migration/run.mjs: playwright chromium.launch',
    'tools/pilot/qualify-host-pages.mjs: playwright chromium.launch',
    'tools/pilot/qualify-rsbuild.mjs: playwright chromium.launch',
    'tools/pilot/rsbuild-start-boundary.mjs: playwright chromium.launch',
    'tools/pms/__tests__/next-browser-profile-test.js: test double launchWithNextBrowserProfile',
    'tools/pms/engines.mjs: playwright playwright._electron.launch',
    'tools/pms/engines.mjs: playwright launcher.launch',
    'tools/pms/qualify-next-pages.mjs: puppeteer puppeteer.launch',
    'tools/pms/qualify-next-semantic-dev.mjs: puppeteer launchWithNextBrowserProfile',
    'tools/pms/qualify-next.mjs: puppeteer puppeteer.launch',
    'tools/pms/semantic-dev-probes.mjs: puppeteer puppeteer.default.launch',
  ]);
  // No exception outlives the call it names.
  expect(excused).toEqual(
    Object.entries(NOT_A_LIBRARY_LAUNCH).flatMap(([file, calls]) =>
      calls.map((call) => `${file}: ${call}`),
    ),
  );
});
