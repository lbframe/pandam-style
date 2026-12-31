/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * CE-09.2 (#67): the files, the addresses and the host variables that a
 * definition names. The hosts have their own suites, and
 * `packages/vite/test/resource-files.test.mjs` the one of a development server.
 */

'use strict';

const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { openAgentProject } = require('./agent-helpers');
const { blockFont } = require('./block-font');
const {
  comparePublished,
  differential,
  loadCompiler,
  measure,
  openProject,
} = require('./session-helpers');

const compiler = loadCompiler();
const BROWSER = process.env.PMS_CHROMIUM ?? 'chromium';
const ref = (name) => ['$resource', name];
const sha256 = (bytes) =>
  crypto.createHash('sha256').update(bytes).digest('hex');
const nameOf = (bytes, type) => `assets/${sha256(bytes).slice(0, 20)}.${type}`;

const png = (text = 'one') =>
  Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    Buffer.from(text),
  ]);
const woff2 = (text = 'one') => Buffer.from(`wOF2${text}`);
const SVG = Buffer.from(
  '\uFEFF<?xml version="1.0"?>\n<!-- a > b --><svg xmlns="http://www.w3.org/2000/svg"/>',
);
const BYTES = {
  woff2: woff2(),
  woff: Buffer.from('wOFF1'),
  ttf: Buffer.from('\0\x01\0\0more', 'latin1'),
  otf: Buffer.from('OTTO1'),
  png: png(),
  jpg: Buffer.from('\xff\xd8\xff\xe0', 'latin1'),
  jpeg: Buffer.from('\xff\xd8\xff\xe1', 'latin1'),
  webp: Buffer.from('RIFF1234WEBP'),
  gif: Buffer.from('GIF89a1'),
  avif: Buffer.from('\0\0\0\x18ftypmif1\0\0\0\0miafavif', 'latin1'),
  svg: SVG,
};
const FONTS = ['woff2', 'woff', 'ttf', 'otf'];
const CDN = 'https://cdn.example.com';

const asset = (value, more) => ({ kind: 'asset', value, ...more });
const font = (...src) => ({
  kind: 'fontFace',
  value: { family: 'Probe', faces: [{ src }] },
});
/** A page takes one image. Several are the layers of a resource. */
const layers = (...names) => ({
  kind: 'background',
  value: names.map((name) => ({ image: ref(name) })),
});
const LAYERS = "background: ['$resource', 'layers']";
const variable = (name, type = 'fontFamily') => ({
  kind: 'variable',
  value: { name, type },
});

/** The valid fixture with `resources` and `files`, and a page that uses `use`. */
function open(resources, { files = {}, families, use, more, options } = {}) {
  const project = openProject('valid', {
    trackRevisions: true,
    ...(options ?? {}),
  });
  project.session.close?.();
  // The fixture shares its definition with other projects, from outside this one.
  const definitionFile = project.src('design/system.js');
  const write = (file, bytes) => {
    const target = path.resolve(path.dirname(definitionFile), file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
    return target;
  };
  for (const [file, bytes] of Object.entries(files)) write(file, bytes);
  const valid = project.reloadDefinition();
  const definitionOf = (nextResources, nextFamilies = families) => ({
    ...valid,
    resourceOrigins: [CDN],
    ...more,
    resources: { ...valid.resources, ...nextResources },
    tokens: {
      ...valid.tokens,
      fontFamilies: {
        ...valid.tokens.fontFamilies,
        ...(nextFamilies == null ? {} : { probe: { value: nextFamilies } }),
      },
    },
  });
  const page = project.src('src/probe.js');
  const styles = (body) =>
    fs.writeFileSync(
      page,
      `import { create, props, token } from '../generated/design.pandamstyle';\nconst s = create({ a: { ${body} } });\nexport const probe = props(s.a);\nexport const t = token;\n`,
    );
  styles(use ?? "display: 'block'");
  const place = {
    rootDir: project.project,
    definitionFile,
  };
  const config = {
    ...place,
    roots: project.roots,
    outDir: project.outDir,
    designSystemFile: project.config.designSystemFile,
    engineOptions: project.config.engineOptions,
    ...options,
  };
  let definition = definitionOf(resources);
  const session = compiler.createProjectSession({ ...config, definition });
  const harness = {
    ...project,
    definitionPath: definitionFile,
    session,
    write,
    styles,
    page,
    define(nextResources, nextFamilies) {
      definition = definitionOf(nextResources, nextFamilies);
      return definition;
    },
    revise(changes = {}) {
      session.applyChanges(changes);
      const validation = session.validate();
      if (validation.ok) session.compile();
      return validation;
    },
    full: () => compiler.buildProject({ ...config, definition }),
    auditState() {
      const request = session.requestFullAudit({});
      return require('./session-helpers').auditStateOf(project.outDir, {
        coveragePath: request.path,
        revisionId: request.revisionId,
      });
    },
    css: () => fs.readFileSync(path.join(project.outDir, 'styles.css'), 'utf8'),
    assets() {
      const directory = path.join(project.outDir, 'assets');
      return fs.existsSync(directory)
        ? fs
            .readdirSync(directory)
            .sort()
            .map((file) => `assets/${file}`)
        : [];
    },
    report: () =>
      JSON.parse(
        fs.readFileSync(path.join(project.outDir, 'build-report.json')),
      ),
  };
  return harness;
}

const refusalOf = (validation) => {
  expect(validation.ok).toBe(false);
  const [{ code, message, context }] = validation.diagnostics;
  return { code, message, context };
};

describe('files', () => {
  test('each type is loaded by its name beside the stylesheet', () => {
    const files = {};
    const resources = {};
    for (const [type, bytes] of Object.entries(BYTES)) {
      files[`files/a.${type}`] = bytes;
      resources[type] = FONTS.includes(type)
        ? font({ file: `./files/a.${type}` })
        : asset({
            file: `files/a.${type}`,
            ...(type === 'svg' ? { svg: true } : {}),
          });
      if (resources[type].kind === 'fontFace')
        resources[type].value.family = `Probe ${type}`;
    }
    const images = Object.keys(BYTES).filter((type) => !FONTS.includes(type));
    resources.layers = layers(...images);
    const project = open(resources, {
      files,
      families: [...FONTS.map(ref), 'serif'],
      use: `${LAYERS}, fontFamily: token('fontFamilies.probe')`,
    });
    expect(
      project.revise().diagnostics.filter((d) => d.severity === 'error'),
    ).toEqual([]);
    const css = project.css();
    const format = {
      woff2: 'woff2',
      woff: 'woff',
      ttf: 'truetype',
      otf: 'opentype',
    };
    for (const [type, bytes] of Object.entries(BYTES)) {
      const name = nameOf(bytes, type === 'jpg' ? 'jpeg' : type);
      expect(css).toContain(
        `url("./${name}")${FONTS.includes(type) ? ` format("${format[type]}")` : ''}`,
      );
      expect(fs.readFileSync(path.join(project.outDir, name))).toEqual(bytes);
    }
    expect(project.assets()).toHaveLength(Object.keys(BYTES).length);
    expect(project.report().loads).toEqual({
      font: { self: true, origins: [] },
      image: { self: true, origins: [] },
    });
    expect(comparePublished(project).findings).toEqual([]);
  });

  // [path, reason, whether the path is told]
  const HOSTILE = [
    ['', 'file-path'],
    ['/etc/passwd', 'file-path'],
    ['//cdn.example.com/a.png', 'file-path'],
    ['C:\\a.png', 'file-path'],
    ['files\\a.png', 'file-path'],
    ['files/a.png\0', 'file-path'],
    ['files/\na.png', 'file-path'],
    ['files/%2e%2e/a.png', 'file-path'],
    ['files/a%2epng', 'file-path'],
    ['files/a".png', 'file-path'],
    ["files/a'.png", 'file-path'],
    ['files/a.png?x', 'file-path'],
    ['files//a.png', 'file-path'],
    ['file:///etc/passwd', 'file-path'],
    // eslint-disable-next-line no-script-url
    ['javascript:alert(1)', 'file-path'],
    ['data:image/png;base64,AA', 'file-path'],
    ['https://cdn.example.com/a.png', 'file-path'],
    ['a'.repeat(3000) + '.png', 'file-path'],
    [7, 'file-path'],
    [null, 'file-path'],
    [['files/a.png'], 'file-path'],
    ['../../../../../../../../etc/passwd', 'file-outside', true],
    ['__proto__', 'file-missing', true],
    ['files/none.png', 'file-missing', true],
    ['files/a.png/b.png', 'file-missing', true],
    ['files', 'file-regular', true],
    ['files/link-out.png', 'file-outside', true],
    ['files/dir-out/a.png', 'file-outside', true],
    ['files/text.png', 'file-type', true],
    ['files/font.png', 'file-type', true],
    ['files/a.jpg', 'file-type', true],
    ['files/a.woff2', 'file-type', true],
    ['files/a', 'file-type', true],
    ['files/plain.svg', 'file-svg', true],
    ['files/big.png', 'file-size', true],
  ];
  test('a refusal has the resource, the path, a reason and no absolute path', () => {
    const project = open(
      {},
      {
        files: {
          'files/a.png': png(),
          'files/a.jpg': png(),
          'files/a.woff2': woff2(),
          'files/a': png(),
          'files/text.png': 'SECRET-CONTENT',
          'files/font.png': woff2(),
          'files/plain.svg': SVG,
        },
      },
    );
    const outside = fs.mkdtempSync(`${project.project}-outside-`);
    try {
      fs.writeFileSync(path.join(outside, 'a.png'), png());
      const files = path.join(path.dirname(project.definitionPath), 'files');
      fs.symlinkSync(
        path.join(outside, 'a.png'),
        path.join(files, 'link-out.png'),
      );
      fs.symlinkSync(outside, path.join(files, 'dir-out'));
      const big = fs.openSync(path.join(files, 'big.png'), 'w');
      fs.writeSync(big, png());
      fs.ftruncateSync(big, 10 * 1024 * 1024 + 1);
      fs.closeSync(big);
      for (const [file, reason, told] of HOSTILE) {
        const { code, message, context } = refusalOf(
          project.revise({
            definition: project.define({ x: asset({ file }) }),
          }),
        );
        expect([file, code, context.reason]).toEqual([
          file,
          'PMS_INVALID_RESOURCE',
          reason,
        ]);
        expect(context.path.slice(1)).toEqual(['value', 'file']);
        const text = message + JSON.stringify(context);
        expect(text).not.toContain(project.project);
        expect(text).not.toContain(outside);
        expect(text).not.toContain('SECRET');
        if (told !== true && typeof file === 'string' && file !== '')
          expect(text).not.toContain(JSON.stringify(file).slice(1, -1));
      }
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  test('a link inside the project, a space and a letter of another script pass', () => {
    const project = open(
      { x: asset({ file: './files/un é (1).png' }) },
      {
        files: { 'files/real.png': png() },
        use: "backgroundImage: ['$resource', 'x']",
      },
    );
    const files = path.join(path.dirname(project.definitionPath), 'files');
    fs.symlinkSync('real.png', path.join(files, 'un é (1).png'));
    expect(project.revise().ok).toBe(true);
    expect(project.assets()).toEqual([nameOf(png(), 'png')]);
    // The name of the source is in no output.
    for (const file of fs.readdirSync(project.outDir, { recursive: true })) {
      const target = path.join(project.outDir, file);
      if (fs.statSync(target).isFile())
        expect(fs.readFileSync(target, 'utf8')).not.toContain('un é');
    }
  });

  test('the output of the compiler is no source, and a font takes no image', () => {
    const project = open({}, { files: { 'files/a.png': png() } });
    fs.mkdirSync(project.outDir, { recursive: true });
    fs.writeFileSync(path.join(project.outDir, 'own.png'), png());
    const own = path
      .relative(
        path.dirname(project.definitionPath),
        path.join(project.outDir, 'own.png'),
      )
      .split(path.sep)
      .join('/');
    const reason = (resource) =>
      refusalOf(project.revise({ definition: project.define({ x: resource }) }))
        .context.reason;
    expect(reason(asset({ file: own }))).toBe('file-output');
    expect(reason(font({ file: 'files/a.png' }))).toBe('file-type');
    expect(reason(asset({ file: 'files/a.png', svg: true }))).toBe('file-svg');
    expect(reason(asset({ file: 'files/a.png', svg: 'yes' }))).toBe('file-svg');
    expect(reason(asset({ file: 'files/a.png', url: `${CDN}/a.png` }))).toBe(
      'asset-source',
    );
    expect(reason(asset({}))).toBe('asset-source');
    expect(reason(asset(JSON.parse('{"__proto__": "x"}')))).toBe(
      'asset-source',
    );
  });
});

describe('an SVG', () => {
  const ELEMENT = '<svg xmlns="http://www.w3.org/2000/svg"/>';
  const DTD =
    'PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"';
  const read = (text) => {
    const project = open(
      { x: asset({ file: 'a.svg', svg: true }) },
      { files: { 'a.svg': text } },
    );
    const validation = project.revise();
    return validation.ok ? null : refusalOf(validation);
  };

  test('it can have a doctype without an internal subset', () => {
    for (const start of [
      '<!DOCTYPE svg>',
      `<!DOCTYPE svg ${DTD}>`,
      "<?xml version='1.0'?>\n<!-- a -->\n<!DOCTYPE svg SYSTEM 'svg11.dtd' >\n<!-- b -->",
    ])
      expect([start, read(start + ELEMENT)]).toEqual([start, null]);
    for (const start of [
      '<!DOCTYPE svg [<!ENTITY a "b">]>',
      `<!DOCTYPE svg ${DTD} [<!ENTITY a "b">]>`,
      '<!DOCTYPE svg SYSTEM "a[<!ENTITY">',
      '<!DOCTYPE svg><!DOCTYPE svg>',
      '<!DOCTYPE html>',
      '<!DOCTYPE svg',
      '<!-- a',
      'text',
    ]) {
      const { message, context } = read(start + ELEMENT);
      expect([start, context.reason]).toEqual([start, 'file-type']);
      expect(message).toContain('A doctype has no internal subset');
    }
  });

  test('its start is read once, whatever stands before it', () => {
    // Twice the time for each comment would never end: the limit stops it.
    const refused = vm.runInNewContext(
      'read()',
      { read: () => read('<!---->'.repeat(500)).context.reason },
      { timeout: 20000 },
    );
    expect(refused).toBe('file-type');
    expect(read('<!---->'.repeat(500) + ELEMENT)).toBe(null);
  });
});

describe('addresses', () => {
  const HOSTILE = [
    ['http://cdn.example.com/a.png', 'url-scheme'],
    ['//cdn.example.com/a.png', 'url-scheme'],
    ['/a.png', 'url-scheme'],
    // eslint-disable-next-line no-script-url
    ['javascript:alert(1)', 'url-scheme'],
    ['file:///etc/passwd', 'url-scheme'],
    ['blob:https://cdn.example.com/1', 'url-scheme'],
    ['https:cdn.example.com/a.png', 'url-scheme'],
    ['https:\\\\cdn.example.com\\a.png', 'url-scheme'],
    ['https:///cdn.example.com/a.png', 'url-scheme'],
    ['data:image/png;base64,AA', 'url-data'],
    [' data:image/png;base64,AA', 'url-data'],
    ['https://user:hunter2@cdn.example.com/a.png', 'url-credentials'],
    ['https://user@cdn.example.com/a.png', 'url-credentials'],
    ['https://cdn.example.com', 'url-form'],
    ['https://cdn.example.com:443/a.png', 'url-form'],
    ['https://CDN.example.com/a.png', 'url-form'],
    ['https://cdn.example.com/a/../b.png', 'url-form'],
    ['https://cdn.example.com/%2e%2e/b.png', 'url-form'],
    ['https://cdn.example.com/a.png#x', 'url-form'],
    ['https://cdn.example.com/a.png#', 'url-form'],
    ['https://cdn.example.com/a b.png', 'url-form'],
    ['https://cdn.example.com/a".png', 'url-form'],
    ['https://cdn.example.com\\a.png', 'url-form'],
    ['https://cdn.example.com/a\n.png', 'url-form'],
    ['https://cdn.example.com/\0', 'url-form'],
    ['https://cdn.exämple.com/a.png', 'url-form'],
    ['https://[/a.png', 'url-form'],
    [`${CDN}/${'a'.repeat(3000)}`, 'url-form'],
    [7, 'url-form'],
    [{}, 'url-form'],
    ['https://xn--cdn-exmple-w5a.com/a.png', 'url-origin'],
    ['https://cdn.example.com.evil.example/a.png', 'url-origin'],
    ['https://cdn.example.com:8443/a.png', 'url-origin'],
    [`${CDN}/a.svg`, 'file-svg'],
    [`${CDN}/a.woff2`, 'file-type'],
  ];
  test('only an exact https: address of a declared origin passes', () => {
    const project = open({});
    for (const [url, reason] of HOSTILE) {
      const read = (resource) =>
        refusalOf(
          project.revise({ definition: project.define({ x: resource }) }),
        );
      const { code, message, context } = read(asset({ url }));
      expect([url, code, context.reason]).toEqual([
        url,
        'PMS_INVALID_RESOURCE',
        reason,
      ]);
      expect(context.path.slice(1)).toEqual(['value', 'url']);
      expect(message + JSON.stringify(context)).not.toContain('hunter2');
      if (!reason.startsWith('url-')) continue;
      // The same reading in a font.
      const inFont = read(font({ url })).context;
      expect([url, inFont.reason]).toEqual([url, reason]);
      expect(inFont.path.slice(1)).toEqual([
        'value',
        'faces',
        '0',
        'src',
        '0',
        'url',
      ]);
    }
  });

  test('its text is escaped and quoted, and the facts have its origin', () => {
    const marks = `${CDN}/a(1)'),url(x).png?a=1&b=%22`;
    const project = open(
      {
        x: asset({ url: marks }),
        face: font({ url: `${CDN}/f.woff2` }, { url: `${CDN}/font?id=3` }),
        logo: asset({ url: 'https://img.example.com/a.svg', svg: true }),
        layers: layers('x', 'logo'),
      },
      {
        more: { resourceOrigins: [CDN, 'https://img.example.com'] },
        families: [ref('face'), 'serif'],
        use: `${LAYERS}, fontFamily: token('fontFamilies.probe')`,
      },
    );
    expect(project.revise().ok).toBe(true);
    const css = project.css();
    expect(css).toContain(`url("${marks}")`);
    expect(css).toContain('url("https://img.example.com/a.svg")');
    expect(css).toContain(
      `src:url("${CDN}/f.woff2") format("woff2"),url("${CDN}/font?id=3");`,
    );
    expect(project.assets()).toEqual([]);
    expect(project.report().loads).toEqual({
      font: { self: false, origins: [CDN] },
      image: { self: false, origins: [CDN, 'https://img.example.com'] },
    });
    // Nothing uses the image: the facts are those of the stylesheet.
    project.styles("fontFamily: token('fontFamilies.probe')");
    expect(
      differential(project, 'unused', { changed: [project.page] }).findings,
    ).toEqual([]);
    expect(Object.keys(project.report().loads)).toEqual(['font']);
  });

  test('no part of an address is read as a part of the rule', () => {
    const urls = [
      `${CDN}/a?x={1}`,
      `${CDN}/a?x=::before`,
      `${CDN}/a?x=}.a,.b:root{color:red}`,
      `${CDN}/a?@media{x::y};0px+500ms`,
      `${CDN}/a?var(--stylex-logical-start)`,
    ];
    for (const useCSSLayers of [true, false])
      for (const url of urls) {
        const css = (address) => {
          const system = compiler.buildDesignSystem({
            systemId: 'address@1',
            resourceOrigins: [CDN],
            conditions: { wide: '@media (min-width: 10px)', on: ':hover' },
            resources: { x: asset({ url: address }) },
          });
          const { injected } = system.create({
            a: {
              backgroundImage: { base: ref('x'), wide: ref('x'), on: ref('x') },
            },
          });
          return compiler
            .processStylexRules(
              Object.entries(injected).map(([key, { priority, ...rule }]) => [
                key,
                rule,
                priority,
              ]),
              { useLayers: useCSSLayers },
            )
            .replaceAll(address, 'URL')
            .replace(/\bx[a-z0-9]{4,}/g, 'CLASS');
        };
        expect([url, css(url)]).toEqual([url, css(`${CDN}/plain`)]);
      }
  });

  test('the facts of an address that is a font and an image follow its place', () => {
    const url = `${CDN}/asset?id=1`;
    const project = open(
      { face: font({ url }), hero: asset({ url }) },
      {
        families: [ref('face'), 'serif'],
        use: "fontFamily: token('fontFamilies.probe')",
      },
    );
    expect(project.revise().ok).toBe(true);
    const own = { self: false, origins: [CDN] };
    expect(project.report().loads).toEqual({ font: own });
    project.styles(
      "fontFamily: token('fontFamilies.probe'), backgroundImage: ['$resource', 'hero']",
    );
    expect(
      differential(project, 'both', { changed: [project.page] }).findings,
    ).toEqual([]);
    expect(project.report().loads).toEqual({ font: own, image: own });
    project.styles("backgroundImage: ['$resource', 'hero']");
    expect(
      project.revise({
        changed: [project.page],
        definition: project.define(
          { face: font({ url }), hero: asset({ url }) },
          null,
        ),
      }).ok,
    ).toBe(true);
    expect(project.report().loads).toEqual({ image: own });
  });

  test('an origin is exact, https: and listed once', () => {
    const project = open({});
    for (const resourceOrigins of [
      'https://cdn.example.com',
      ['http://cdn.example.com'],
      ['https://cdn.example.com/'],
      ['https://cdn.example.com/a'],
      ['https://*.example.com'],
      ['https://a.example;x'],
      ["https://a'b.example"],
      ['https://user:pw@cdn.example.com'],
      ['https://CDN.example.com'],
      ['https://exämple.com'],
      ['*'],
      [CDN, CDN],
      [7],
      [null],
    ]) {
      const { code, context } = refusalOf(
        project.revise({
          definition: { ...project.define({}), resourceOrigins },
        }),
      );
      expect([resourceOrigins, code, context.reason]).toEqual([
        resourceOrigins,
        'PMS_INVALID_DEFINITION',
        'resource-origins',
      ]);
    }
  });
});

describe('host variables', () => {
  test('a font token uses it with the next family after it', () => {
    const project = open(
      { brand: variable('--font-brand') },
      {
        families: [ref('brand'), 'system-ui', 'serif'],
        use: "fontFamily: token('fontFamilies.probe')",
      },
    );
    expect(project.revise().ok).toBe(true);
    expect(project.css()).toContain(
      ':var(--font-brand, system-ui), system-ui, serif;',
    );
    expect(project.report().loads).toBeUndefined();
    expect(comparePublished(project).findings).toEqual([]);
  });

  test('an unsafe name, another type or no family after it is refused', () => {
    const project = open({});
    const reasonOf = (resources, families) =>
      refusalOf(
        project.revise({ definition: project.define(resources, families) }),
      ).context.reason;
    for (const name of [
      'font-brand',
      '--',
      '--1a',
      '--a b',
      '--a)',
      '--a;color:red',
      '--a\\29',
      '--a\n',
      '--é',
      `--${'a'.repeat(80)}`,
      7,
      null,
    ])
      expect([name, reasonOf({ brand: variable(name) })]).toEqual([
        name,
        'variable-name',
      ]);
    const brand = variable('--font-brand');
    expect(reasonOf({ brand: variable('--a', 'color') })).toMatch(/word|type/);
    expect(reasonOf({ brand }, [ref('brand')])).toBe('font-fallback');
  });

  test('a name that the compiler can give to a token is refused', () => {
    const families = [ref('brand'), 'serif'];
    const own = compiler.buildDesignSystem({
      systemId: 'names@1',
      tokens: { fontFamilies: { body: { value: 'serif' } } },
    });
    const [, token] = /(--x[0-9a-z]+):serif/.exec(own.renderCss());
    const refusal = (name, options) => {
      const project = open({ brand: variable(name) }, { families, options });
      const validation = project.revise();
      return validation.ok ? null : refusalOf(validation);
    };
    for (const name of [token, '--x1z141z3', '--stylex-logical-start']) {
      const { message, context } = refusal(name);
      expect([name, context.reason]).toEqual([name, 'variable-reserved']);
      expect(message).toContain('--font-brand');
    }
    for (const name of ['--x1z141z4', '--x-brand', '--xBrand', '--x', '--x01'])
      expect([name, refusal(name)]).toEqual([name, null]);
    const options = { engineOptions: { classNamePrefix: 'font-' } };
    expect(refusal('--font-brand', options).context.reason).toBe(
      'variable-reserved',
    );
    expect(refusal(token, options)).toBe(null);
  });

  test('a page cannot use a font or a variable by its name', () => {
    const project = open(
      { brand: variable('--font-brand'), hero: asset({ url: `${CDN}/a.png` }) },
      { use: "fontFamily: ['$resource', 'brand']" },
    );
    expect(project.revise().ok).toBe(false);
    for (const body of [
      "fontFamily: 'var(--font-brand)'",
      "fontFamily: 'var(--undeclared)'",
      `backgroundImage: 'url("${CDN}/a.png")'`,
      "backgroundImage: ['$resource', 'other']",
      "backgroundImage: ['$resource', 'brand']",
      `backgroundImage: ['$resource', '${CDN}/a.png']`,
      "borderImageSource: ['$resource', 'hero']",
      "color: ['$resource', 'hero']",
    ]) {
      project.styles(body);
      expect([body, project.revise({ changed: [project.page] }).ok]).toEqual([
        body,
        false,
      ]);
    }
    project.styles("backgroundImage: ['$resource', 'hero']");
    expect(
      differential(project, 'by name', { changed: [project.page] }).findings,
    ).toEqual([]);
  });
});

describe('revisions', () => {
  const use = "backgroundImage: ['$resource', 'hero']";
  const step = (project, label, changes) => {
    const { findings, validation } = differential(project, label, changes);
    expect([label, findings]).toEqual([label, []]);
    return validation;
  };

  test('an edit, a rename, a removal and a return are those of a cold build', () => {
    const hero = asset({ file: 'files/hero.png' });
    const project = open({ hero }, { files: { 'files/hero.png': png() }, use });
    expect(step(project, 'first').ok).toBe(true);
    const [one, two] = [nameOf(png(), 'png'), nameOf(png('two'), 'png')];
    expect(project.assets()).toEqual([one]);

    const file = project.write('files/hero.png', png('two'));
    expect(step(project, 'the same name').ok).toBe(true);
    expect(project.assets()).toEqual([two]);
    expect(project.css()).toContain(two);

    // The same bytes under another name: the output does not change.
    const css = project.css();
    const other = project.write('files/other.png', '');
    fs.renameSync(file, other);
    const renamed = project.define({
      hero: asset({ file: 'files/other.png' }),
    });
    expect(step(project, 'renamed', { definition: renamed }).ok).toBe(true);
    expect(project.assets()).toEqual([two]);
    expect(project.css().split('\n').slice(1)).toEqual(
      css.split('\n').slice(1),
    );

    // A refused revision publishes nothing.
    fs.rmSync(other);
    const gone = step(project, 'removed');
    expect(refusalOf(gone).context.reason).toBe('file-missing');
    project.write('files/other.png', 'not an image');
    expect(refusalOf(step(project, 'refused')).context.reason).toBe(
      'file-type',
    );

    project.write('files/other.png', png());
    expect(step(project, 'back').ok).toBe(true);
    expect(project.assets()).toEqual([one]);

    project.styles("display: 'block'");
    step(project, 'unused', { changed: [project.page] });
    expect(project.assets()).toEqual([]);
  });

  test('generated content and the image of a list load their file as any style', () => {
    const resources = {
      hero: asset({ file: 'files/a.png' }),
      label: {
        kind: 'content',
        value: [{ image: ref('hero') }, ' new'],
      },
      plain: { kind: 'content', value: ['new'] },
    };
    const project = open(resources, {
      files: { 'files/a.png': png() },
      use: "content: ['$resource', 'label']",
      more: {
        propertyDomains: { listStyleImage: { values: ['none'] } },
      },
    });
    const [one, two] = [nameOf(png(), 'png'), nameOf(png('two'), 'png')];
    const loads = { image: { self: true, origins: [] } };
    expect(step(project, 'content').ok).toBe(true);
    expect(project.css()).toContain(`content:url("./${one}") " new"`);
    expect(project.assets()).toEqual([one]);
    expect(project.report().loads).toEqual(loads);

    project.write('files/a.png', png('two'));
    expect(step(project, 'edited').ok).toBe(true);
    expect(project.css()).toContain(`content:url("./${two}")`);
    expect(project.assets()).toEqual([two]);

    project.styles("listStyleImage: ['$resource', 'hero']");
    expect(step(project, 'list', { changed: [project.page] }).ok).toBe(true);
    expect(project.css()).toContain(`list-style-image:url("./${two}")`);
    expect(project.report().loads).toEqual(loads);

    project.styles("listStyleImage: 'none', content: ['$resource', 'plain']");
    expect(step(project, 'none', { changed: [project.page] }).ok).toBe(true);
    expect(project.assets()).toEqual([]);
    expect(project.report().loads).toBeUndefined();

    project.styles("content: ['$resource', 'label']");
    expect(step(project, 'again', { changed: [project.page] }).ok).toBe(true);
    const { hero, ...others } = resources;
    const gone = step(project, 'removed', {
      definition: project.define(others),
    });
    expect(refusalOf(gone).code).toBe('PMS_MISSING_RESOURCE');
    // A public text cannot carry a private image out.
    const hidden = step(project, 'private', {
      definition: project.define({
        ...resources,
        hero: { ...hero, visibility: 'private' },
      }),
    });
    expect(refusalOf(hidden).code).toBe('PMS_PRIVATE_RESOURCE');
    expect(
      step(project, 'back', { definition: project.define(resources) }).ok,
    ).toBe(true);
  });

  test('two resources with one file share one output', () => {
    const project = open(
      {
        hero: asset({ file: 'files/a.png' }),
        copy: asset({ file: 'files/b.png' }),
        again: asset({ file: './files/a.png' }),
        named: { kind: 'asset', value: ref('hero') },
        layers: layers('hero', 'copy', 'again', 'named'),
      },
      {
        files: { 'files/a.png': png(), 'files/b.png': png() },
        use: LAYERS,
      },
    );
    step(project, 'shared');
    expect(project.assets()).toEqual([nameOf(png(), 'png')]);
    project.write('files/b.png', png('two'));
    step(project, 'no longer one');
    expect(project.assets()).toEqual(
      [nameOf(png(), 'png'), nameOf(png('two'), 'png')].sort(),
    );
  });

  test('a definition without files reads none, and a settled file is read once', () => {
    const reads = (project, act) => {
      const { counters } = measure(act);
      return counters.resource_file_reads ?? 0;
    };
    const none = open({});
    expect(
      reads(none, () => {
        none.revise();
        none.styles("display: 'flex'");
        none.revise({ changed: [none.page] });
      }),
    ).toBe(0);
    const project = open(
      { hero: asset({ file: 'files/a.png' }) },
      { files: {}, use },
    );
    const file = project.write('files/a.png', png());
    const past = new Date(Date.now() - 60_000);
    fs.utimesSync(file, past, past);
    // The time of the change of a file cannot be set: wait until it settles.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2100);
    project.revise();
    expect(
      reads(project, () => {
        project.styles(`${use}, display: 'flex'`);
        expect(project.revise({ changed: [project.page] }).ok).toBe(true);
        const definition = project.define({
          hero: asset({ file: 'files/a.png' }),
          other: asset({ url: `${CDN}/a.png` }),
        });
        expect(project.revise({ definition }).ok).toBe(true);
      }),
    ).toBe(0);
  });
});

test('an agent learns the name of a public image and nothing else', async () => {
  const valid = openProject('valid').reloadDefinition();
  const origin = 'https://origin-sentinel.example';
  const project = await openAgentProject('valid', {
    definition: {
      ...valid,
      resourceOrigins: [origin],
      tokens: {
        ...valid.tokens,
        fontFamilies: {
          ...valid.tokens.fontFamilies,
          // The value of a public token shows its families.
          probe: {
            value: [ref('nameSentinel'), 'serif'],
            visibility: 'private',
          },
        },
      },
      resources: {
        hero: asset({ url: `${origin}/address-sentinel.png` }),
        imageSentinel: asset(
          { url: `${origin}/b.png` },
          { visibility: 'private' },
        ),
        nameSentinel: variable('--variable-sentinel'),
      },
    },
  });
  try {
    const rev = await project.revision();
    const ask = (text) => project.dispatch('query', { rev, text });
    const answers = [
      await ask('hero'),
      await ask('sentinel'),
      await project.dispatch('context', {
        rev,
        task: { objective: { text: 'hero sentinel image' } },
        budget: { bytes: 16384 },
      }),
    ];
    for (const answer of answers) {
      expect(answer.failure ?? null).toBe(null);
      expect(answer.outcome).toBe('success');
      expect(JSON.stringify(answer)).not.toMatch(
        /(?:image|name)Sentinel|(?:address|origin|variable)-sentinel/,
      );
    }
    expect(JSON.stringify(answers[0])).toContain('hero');
    expect((await project.session.validate(rev)).ok).toBe(true);
    await project.session.compile(rev);
    const { outDir } = project.fixture;
    for (const file of [
      'design.pandamstyle.js',
      'design.pandamstyle.d.ts',
      'manifest.json',
    ]) {
      const text = fs.readFileSync(path.join(outDir, file), 'utf8');
      expect(text).toContain('hero');
      expect(text).not.toMatch(
        /(?:image|name)Sentinel|(?:address|origin|variable)-sentinel/,
      );
    }
  } finally {
    await project.close();
  }
}, 60000);

/** What `job` reads in Chrome. */
function inBrowser(job) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-files-'));
  try {
    const file = path.join(dir, 'job.json');
    fs.writeFileSync(file, JSON.stringify(job));
    const child = spawnSync(
      process.execPath,
      [path.join(__dirname, 'selectors-browser.mjs'), BROWSER, file],
      { encoding: 'utf8', timeout: 120000, maxBuffer: 1 << 28 },
    );
    if (child.status !== 0)
      throw new Error(
        `CE-09.2 needs Chrome (PMS_CHROMIUM=${BROWSER}): ${child.stderr || child.error}`,
      );
    return JSON.parse(child.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * One published project below a base path, opened in Chrome from a page that is
 * deeper than the stylesheet. The policy is written from the published facts.
 * An address outside `served` is a 404.
 */
describe('in the browser', () => {
  const APP = 'https://app.example.com';
  const BASE = `${APP}/sub/app/`;
  const IMAGES = 'https://img.example.com';
  const PICTURE = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#008000"/></svg>',
  );
  const FONT = blockFont();
  const PAINTED = [0, 128, 0];
  const EMPTY = [255, 255, 255];
  const base64 = (bytes) => Buffer.from(bytes).toString('base64');

  const LOCAL = {
    face: font({ file: './files/a.ttf' }),
    hero: asset({ file: 'files/a.svg', svg: true }),
  };
  const REMOTE = {
    face: font({ url: `${CDN}/fonts/a.ttf` }),
    hero: asset({ url: `${IMAGES}/a.svg`, svg: true }),
  };
  const publish = (resources) => {
    const project = open(resources, {
      files: { 'files/a.ttf': FONT, 'files/a.svg': PICTURE },
      more: { resourceOrigins: [CDN, IMAGES] },
      families: [ref('face'), 'monospace'],
      use: "backgroundImage: ['$resource', 'hero'], fontFamily: token('fontFamilies.probe')",
    });
    expect(
      project.revise().diagnostics.filter((d) => d.severity === 'error'),
    ).toEqual([]);
    return project;
  };

  /** The policy that the facts of the report ask for. */
  const policyOf = ({ loads }) => {
    const words = (kind) => {
      const { self, origins } = loads[kind];
      return [...(self ? ["'self'"] : []), ...origins].join(' ');
    };
    return {
      'default-src': "'none'",
      'style-src': "'self'",
      'font-src': words('font'),
      'img-src': words('image'),
    };
  };

  function read(project, policy, { files = 'sub/app/pandamstyle/' } = {}) {
    const css = project.css();
    // The fixture has other pages, so the classes come from what they set.
    const [, variable] = /(--[\w-]+):"?Probe/.exec(css);
    const classOf = (declaration) => {
      const at = css.indexOf(`{${declaration}`);
      expect([declaration, at]).not.toEqual([declaration, -1]);
      return /\.([\w-]+)[^.}]*$/.exec(css.slice(0, at))[1];
    };
    const text = classOf(`font-family:var(${variable})`);
    const image = classOf('background-image:url(');
    const page = `${BASE}account/settings`;
    const served = {
      [page]: {
        type: 'text/html',
        headers: {
          'content-security-policy': Object.entries(policy)
            .map((words) => words.join(' '))
            .join(';'),
        },
        body: base64(
          `<!doctype html><link rel="stylesheet" href="${BASE}pandamstyle/styles.css"><p><span id="text" class="${text}">iiiiiiii</span></p><p id="image" class="${image}">&nbsp;</p>`,
        ),
      },
      [`${BASE}pandamstyle/styles.css`]: {
        type: 'text/css',
        body: base64(css),
      },
      [`${CDN}/fonts/a.ttf`]: {
        type: 'font/ttf',
        headers: { 'access-control-allow-origin': APP },
        body: base64(FONT),
      },
      [`${IMAGES}/a.svg`]: { type: 'image/svg+xml', body: base64(PICTURE) },
    };
    for (const name of project.assets())
      served[`${APP}/${files}${name}`] = {
        type: name.endsWith('.svg') ? 'image/svg+xml' : 'font/ttf',
        body: base64(fs.readFileSync(path.join(project.outDir, name))),
      };
    const [[loaded, width, color]] = inBrowser({
      pages: [
        {
          url: page,
          served,
          steps: [
            { run: 'document.fonts.ready.then(() => 0)' },
            {
              read: "[...document.fonts].map(({ family, status }) => [family.replaceAll('\"', ''), status])",
            },
            {
              read: "document.querySelector('#text').getBoundingClientRect().width / parseFloat(getComputedStyle(document.querySelector('#text')).fontSize)",
            },
            { pixel: '#image' },
          ],
        },
      ],
    });
    return { loaded, width: Number(width.toFixed(1)), color };
  }
  // Each character of the font is half an em wide.
  const SHOWN = { loaded: [['Probe', 'loaded']], width: 4, color: PAINTED };

  test.each([
    ['the files of the project below a base path', LOCAL],
    ['the font and the image of two declared origins', REMOTE],
  ])(
    'the published facts are a policy that loads %s',
    (_, resources) => {
      const project = publish(resources);
      const policy = policyOf(project.report());
      expect(read(project, policy)).toEqual(SHOWN);
      // Without its word in the policy, each one is refused, and only that one.
      expect(read(project, { ...policy, 'font-src': "'none'" })).toEqual({
        loaded: [['Probe', 'error']],
        width: expect.any(Number),
        color: PAINTED,
      });
      expect(read(project, { ...policy, 'img-src': "'none'" })).toEqual({
        ...SHOWN,
        color: EMPTY,
      });
    },
    180000,
  );

  test('a file at the root of the server is not the file of a base path', () => {
    const project = publish(LOCAL);
    const policy = policyOf(project.report());
    expect(read(project, policy, { files: '' })).toEqual({
      loaded: [['Probe', 'error']],
      width: expect.any(Number),
      color: EMPTY,
    });
  }, 60000);
});
