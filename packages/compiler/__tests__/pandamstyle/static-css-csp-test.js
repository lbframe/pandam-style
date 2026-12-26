/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * AG-12.1: the application gets its styles from the static stylesheet alone.
 *
 * Builds the Vite pilot, serves it with `style-src 'self'` and reads the page
 * in Chrome. A `style` element that the page adds afterwards has to be refused:
 * without that, a page with no policy would pass too. A missing Chrome fails
 * the suite.
 */

'use strict';

const { execFile, execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { promisify } = require('util');

const REPO_ROOT = path.resolve(__dirname, '../../../..');
const BROWSER = process.env.PMS_CHROMIUM ?? 'chromium';
const POLICY =
  "default-src 'none'; script-src 'self'; img-src 'self' data:; style-src 'self'";
const TYPES = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
};
// Runs before the application, in the page, and waits until it has rendered. The
// refusal of the injected style is the last event, so it reports the result.
const PROBE = `
const violations = [];
const result = { before: null, violations };
document.addEventListener('securitypolicyviolation', (event) => {
  violations.push(event.effectiveDirective);
  if (result.before != null)
    document.title = 'PMS_RESULT_' + btoa(JSON.stringify(result));
});
addEventListener('load', () => {
  const measure = () => {
    const styled = document.querySelectorAll('#root [class]');
    if (styled.length === 0) return false;
    const sheets = [...document.styleSheets];
    result.before = {
      violations: [...violations],
      styled: styled.length,
      inline: document.querySelectorAll('style, [style]').length,
      adopted: document.adoptedStyleSheets.length,
      sheets: sheets.map((sheet) => new URL(sheet.href).pathname),
      display: getComputedStyle(document.querySelector('button')).display,
    };
    const style = document.createElement('style');
    style.textContent = ':root { --injected: 1 }';
    document.head.append(style);
    result.injected = getComputedStyle(document.documentElement)
      .getPropertyValue('--injected');
    return true;
  };
  if (!measure())
    new MutationObserver((_, observer) => {
      if (measure()) observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
});
`;

jest.setTimeout(180000);

describe('AG-12.1 static CSS under style-src self', () => {
  let app;
  let server;
  let observed;

  beforeAll(async () => {
    app = fs.mkdtempSync(path.join(os.homedir(), 'pms-csp-'));
    fs.cpSync(path.join(REPO_ROOT, 'examples/pilots/vite-react'), app, {
      recursive: true,
      filter: (file) => !/[\\/](?:node_modules|dist)$/.test(file),
    });
    fs.symlinkSync(
      path.join(REPO_ROOT, 'node_modules'),
      path.join(app, 'node_modules'),
      'dir',
    );
    execFileSync(
      process.execPath,
      [
        path.join(REPO_ROOT, 'node_modules/vite/bin/vite.js'),
        ...['build', '--logLevel', 'error'],
      ],
      { cwd: app, env: { ...process.env, NODE_ENV: 'production' } },
    );
    const dist = path.join(app, 'dist');
    const index = fs
      .readFileSync(path.join(dist, 'index.html'), 'utf8')
      .replace('<head>', '<head><script src="/probe.js"></script>');
    server = http.createServer((request, response) => {
      const { pathname } = new URL(request.url, 'http://localhost');
      const file = path.join(dist, pathname);
      const body =
        pathname === '/'
          ? index
          : pathname === '/probe.js'
            ? PROBE
            : fs.existsSync(file)
              ? fs.readFileSync(file)
              : null;
      response.writeHead(body == null ? 404 : 200, {
        'Content-Security-Policy': POLICY,
        'Content-Type': TYPES[path.extname(pathname) || '.html'] ?? 'image/png',
      });
      response.end(body);
    });
    await new Promise((resolve) =>
      server.listen(0, '127.0.0.1', () => resolve()),
    );
    const { stdout } = await promisify(execFile)(
      BROWSER,
      [
        '--headless',
        '--disable-gpu',
        '--virtual-time-budget=10000',
        `--user-data-dir=${path.join(app, 'profile')}`,
        '--dump-dom',
        `http://127.0.0.1:${server.address().port}/`,
      ],
      { maxBuffer: 8 * 1024 * 1024 },
    );
    const [, encoded] = /<title>PMS_RESULT_([\w+/=]+)<\/title>/.exec(stdout);
    observed = JSON.parse(Buffer.from(encoded, 'base64').toString());
  });

  afterAll(async () => {
    await new Promise((resolve) => server?.close(resolve) ?? resolve());
    fs.rmSync(app, { recursive: true, force: true });
  });

  test('the application is styled by the static stylesheet, without a violation', () => {
    const { before } = observed;
    expect(before.violations).toEqual([]);
    expect(before.styled).toBeGreaterThan(0);
    // The style of the pilot. A button without a stylesheet has another one.
    expect(before.display).toBe('flex');
    expect(before.sheets).toEqual(['/pandamstyle/styles.css']);
  });

  test('nothing injects a style at run time', () => {
    expect(observed.before.inline).toBe(0);
    expect(observed.before.adopted).toBe(0);
  });

  test('the policy refuses a style element that the page adds', () => {
    expect(observed.injected).toBe('');
    expect(observed.violations).toEqual(['style-src-elem']);
  });
});
