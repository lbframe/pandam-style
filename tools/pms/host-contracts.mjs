/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-15.2 (#583): what each announced host does, from the archives, with the
// project of host-pages.mjs when its definition or one page changes:
//
// - a font of the definition and an image of its package reach the page under a
//   policy, and the identity of the package is the one that is installed;
// - with an asset prefix they do too, in a build and in development, which shows
//   an edit, names a file that is gone and shows it again when it is back;
// - a page with the references of two design systems is refused;
// - a module of each accepted extension has its styles (D-SF-01), a file of
//   another format is named, and a page outside the roots that shows the path of
//   the module is not.
//
// Each step has one build. The checks of the first one must see a proxy that
// breaks what they look at.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { inflateRawSync } from 'node:zlib';

// The font of packages/compiler/__tests__/pandamstyle/block-font.js.
const FONT = inflateRawSync(
  Buffer.from(
    [
      '7ZMxTxRBFMd/b9/s5SQXXBpsjBkIsTJoloRQSDRiZwQiFhZG2Zwnl3DLXeTQszEWVGDB',
      'BzDhC+AXMMSCWFjaklAQKmMs14TGDJnd1XjeF7BgXjHvzfvPvLyZ3yDAEG9R7MLS9bg+',
      '9vgSsAcs19Ok8/Lw1TFIDeTHSuv1c/1kPkJwCow3G8mzpDo3C3oZmG42G0k4KjdAHwIT',
      'zbTbC4+IQXtArdWuJ4wwAroJVNOk1yGkAvoOsGtJ2qhsj34A9fW7nfZ61+0yBcb6PEYy',
      '2SGEYCt4BNwrZnlCLNfoH/J3sHh/yXIb65xaNwNq+fJbI1mwn59e7NJ8tYaR43yuEmCw',
      'vAm/26vzt5zLtWPhVxvN45w76as4xGdOZSKPzu3/thjkINhHQUSKeMc/pOfh193yRUuO',
      'nl68+RP0GwPDzUimnh5Pyh8SCs4kKwjrpxFQn5GMuFBA/i+8SjGlOhishWHaE2ouIES5',
      '2vsBw0Slb4i4UvoVIiZZJGWdO7RoU2eVBzRYYYMWCS8Gsv/GWnb53t/PQB+cAQ==',
    ].join(''),
    'base64',
  ),
);
const IMAGE = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#008000"/></svg>',
);

const replaceOne = (text, from, to) => {
  assert.equal(text.split(from).length, 2, `one place in the text: ${from}`);
  return text.replace(from, () => to);
};

const extra = (design, { before = '', style = '', props = '' }) =>
  `import { create, props, token } from '../.pandamstyle/${design}';
${before}
const styles = create({ extra: { paddingLeft: token('spacing.extra')${style} } });
export default function Extra() { return <p id="extra" {...props(styles.extra${props})}>extra</p>; }
`;

const BRAND = 'design/node_modules/@acme/brand/';
const PICTURE = `${BRAND}files/a.svg`;

/** Another version of the package, with an image, and a font of the project. */
function deliver(host, files) {
  host.write(
    `${BRAND}package.json`,
    replaceOne(files[`${BRAND}package.json`], '"1.0.0"', '"1.1.0"'),
  );
  host.write(
    `${BRAND}index.js`,
    replaceOne(
      replaceOne(files[`${BRAND}index.js`], '#0055ff', '#0055fe'),
      '  tokens: {',
      `  resources: { picture: { kind: 'asset', visibility: 'public', value: { file: './files/a.svg', svg: true } } },
  tokens: {`,
    ),
  );
  host.write('design/files/a.ttf', FONT);
  host.write(PICTURE, IMAGE);
  host.write(
    'design/system.js',
    replaceOne(
      files['design/system.js'],
      '  tokens: {\n',
      `  approvedResources: ['brand.picture'],
  resources: {
    face: { kind: 'fontFace', value: { family: 'Delivered', faces: [{ src: [{ file: './files/a.ttf' }] }] } },
  },
  tokens: {
    fontFamilies: { delivered: { value: [['$resource', 'face'], 'monospace'] } },
`,
    ),
  );
  host.write(
    'src/Extra.jsx',
    extra(host.design, {
      style:
        ", fontFamily: token('fontFamilies.delivered'), backgroundImage: ['$resource', 'brand.picture']",
    }),
  );
}

/** What is wrong with the font and the image of the page, by check. */
async function deliveryProblems({
  browser,
  open,
  until,
  url,
  base,
  hostStyles,
  image = IMAGE,
  font = FONT,
}) {
  const live = await open(browser, url);
  const { page, answers, styles } = live;
  try {
    const faces = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts]
        .filter(({ family }) => /Delivered/.test(family))
        .map(({ status }) => status);
    });
    await live.settle();
    const problems = { font: [], image: [], policy: [] };
    if (faces.join() !== 'loaded')
      problems.font.push(`the font is ${faces.join() || 'not declared'}`);
    for (const [type, expected] of [
      ['font', font],
      ['image', image],
    ]) {
      const loaded = answers.filter(
        (answer) => answer.type === type && !answer.url.startsWith('data:'),
      );
      if (loaded.length !== 1 || loaded[0].status !== 200) {
        problems[type].push(
          `answers: ${JSON.stringify(loaded.map(({ url: file, status }) => [status, file]))}`,
        );
        continue;
      }
      const [{ url: file }] = loaded;
      if (!new URL(file).pathname.startsWith(base))
        problems[type].push(`${file} is not below ${base}`);
      const bytes = Buffer.from(await (await fetch(file)).arrayBuffer());
      if (!bytes.equals(expected))
        problems[type].push(`${file} has other bytes`);
    }
    problems.policy = await styles.problems(until, hostStyles);
    return problems;
  } finally {
    await page.close();
  }
}

const identityOf = (host) => {
  const [manifest, report] = ['manifest.json', 'build-report.json'].map(
    (file) =>
      JSON.parse(
        fs.readFileSync(path.join(host.root, '.pandamstyle', file), 'utf8'),
      ).packages,
  );
  assert.deepEqual(report, manifest, 'the report names other packages');
  return manifest;
};

/** The package that is installed, by its name, its version and its content. */
export function packageIdentity(host) {
  const [{ digest, ...identity }, ...others] = identityOf(host);
  const installed = JSON.parse(
    fs.readFileSync(
      path.join(host.root, 'design/node_modules/@acme/brand/package.json'),
      'utf8',
    ),
  );
  assert.deepEqual(others, []);
  assert.deepEqual(identity, {
    prefix: 'brand',
    name: installed.name,
    version: installed.version,
  });
  assert.match(digest, /^(?:sha256:)?[0-9a-f]{16,64}$/);
  return { ...identity, digest };
}

/** What the host says of a build that it must refuse. */
async function refusalOf(host) {
  try {
    await host.build();
  } catch (error) {
    return String(error?.message ?? error);
  }
  throw new assert.AssertionError({ message: `${host.name} accepts the page` });
}

// Runs in the project: the installed compiler publishes a second design system.
const SECOND = `import { createProjectSession } from '@pandamstyle/compiler';
import { token } from '@pandamstyle/compiler/config';
const session = createProjectSession({
  projectId: 'second-system',
  rootDir: new URL('./second', import.meta.url).pathname,
  roots: ['src'],
  outDir: 'generated',
  designSystemFile: 'design.js',
  definition: {
    systemId: 'second@1',
    tokens: { colors: { ink: { value: '#123456' } } },
    recipes: { tag: { base: { color: token('colors.ink') } } },
  },
});
const { revision } = await session.initialize();
const { ok, diagnostics } = await session.validate(revision);
if (!ok) throw new Error(JSON.stringify(diagnostics));
await session.compile(revision);
await session.close();
`;
// Code that no compiler of the project reads: only `props()` can refuse it.
const AT_RUN_TIME = (design) => `import assert from 'node:assert/strict';
import { props, recipes } from './.pandamstyle/${design}';
import { recipes as others } from './second/generated/design.js';
for (const one of [recipes.button(), others.tag()]) assert.ok(props(one).className);
assert.throws(() => props(recipes.button(), others.tag()), /different design systems/);
`;

/** Runs a module in the project, with its installed packages. */
function runIn(host, name, text) {
  host.write(name, text);
  const { status, stderr } = spawnSync(process.execPath, [name], {
    cwd: host.root,
    encoding: 'utf8',
  });
  assert.equal(status, 0, stderr);
}

// Each has another value, so that the styles of one do not serve another.
const ACCEPTED = {
  js: ['paddingLeft', 'spacing.dynamic', '23px'],
  jsx: ['paddingRight', 'spacing.turned', '24px'],
  mjs: ['paddingTop', 'spacing.lazy', '29px'],
  ts: ['paddingBottom', 'spacing.extra', '71px'],
  tsx: ['marginTop', 'spacing.orphan', '73px'],
};
const moduleOf = (design, extension, [property, value]) => {
  const type = /^tsx?$/.test(extension) ? ': string' : '';
  return `import { createElement } from 'react';
import { create, props, token } from '../.pandamstyle/${design}';
const styles = create({ own: { ${property}: token('${value}') } });
const title${type} = '${extension}';
export default () => createElement('p', { id: 'from-${extension}', title, ...props(styles.own) });
`;
};

const FORMATS = ['vue', 'svelte', 'astro', 'mdx', 'mts', 'cts'];
const named = (text, format) =>
  text.includes('PMS_UNSUPPORTED_FEATURE') &&
  text.includes(`src/View.${format} is a`) &&
  text.includes('.js, .jsx, .mjs, .cjs, .ts, .tsx');

/**
 * The steps, after the ones of `qualifyHostPages`. `files` are those of the
 * project and `reset` writes them again. `open`, `until` and `proxy` are the
 * tools of its checks, `hostStyles` and `developmentStyles` those of the host in
 * each mode, `row` writes a line of the report, and `refusal` runs in an open page
 * and gives the error that the host shows over it.
 */
export async function qualifyContracts({
  host,
  browser,
  base,
  files,
  reset,
  open,
  until,
  proxy,
  hostStyles,
  developmentStyles,
  refusal,
  row,
}) {
  const before = packageIdentity(host);
  let started = performance.now();
  reset();
  deliver(host, files);
  await host.build();
  const identity = packageIdentity(host);
  // The identity is the one of the installed package, not a constant.
  assert.equal(identity.version, '1.1.0');
  assert.notEqual(identity.digest, before.digest);
  const server = await host.start();
  const check = (origin) =>
    deliveryProblems({
      browser,
      open,
      until,
      url: origin + base,
      base,
      hostStyles,
    });
  try {
    assert.deepEqual(
      await check(server.origin),
      { font: [], image: [], policy: [] },
      `${host.name}: the font and the image of the definition`,
    );
    // [the check, the change that it must see]
    for (const [name, change] of [
      [
        'policy',
        (kind, text) =>
          kind === 'policy'
            ? replaceOne(text, "font-src 'self'", "font-src 'none'")
            : text,
      ],
      [
        'policy',
        (kind, text) =>
          kind === 'policy'
            ? replaceOne(text, "img-src 'self'", "img-src 'none'")
            : text,
      ],
      [
        'font',
        (kind, text) =>
          kind === 'css' ? text.replace(/\.ttf/g, '.none') : text,
      ],
      [
        'image',
        (kind, text) =>
          kind === 'css' ? text.replace(/\.svg/g, '.none') : text,
      ],
    ]) {
      const broken = await proxy(server.origin, change);
      try {
        const problems = await check(broken.origin);
        assert.ok(
          problems[name].length > 0,
          `${host.name}: no check of the ${name} sees ${change}`,
        );
      } finally {
        await broken.stop();
      }
    }
  } finally {
    await server.stop();
  }
  row('a font and an image, another version of the package', started, {
    package: identity,
  });

  started = performance.now();
  reset();
  for (const [file, text] of Object.entries(host.prefix.files))
    host.write(file, text);
  deliver(host, files);
  const seen = (origin, styles, delivered) =>
    deliveryProblems({
      browser,
      open,
      until,
      url: origin + base,
      base: host.prefix.path,
      hostStyles: styles,
      ...delivered,
    });
  const none = { font: [], image: [], policy: [] };
  await host.build();
  const built = await host.start();
  try {
    assert.deepEqual(await seen(built.origin, hostStyles), none, host.name);
  } finally {
    await built.stop();
  }
  const live = await host.dev();
  try {
    const shows = (delivered, label) =>
      until(async () => {
        const problems = await seen(live.origin, developmentStyles, delivered);
        assert.deepEqual(problems, none);
        return true;
      }, `${host.name} development: ${label}`);
    await shows({}, 'the font and the image');
    // A host can follow the files of a package by another way than its own ones.
    const font = Buffer.concat([FONT, Buffer.alloc(4)]);
    host.write('design/files/a.ttf', font);
    await shows({ font }, 'an edit of the font');
    const image = Buffer.from(String(IMAGE).replace('#008000', '#000080'));
    host.write(PICTURE, image);
    await shows({ font, image }, 'an edit of the image');
    // The host answers with the error, or shows it on a page that loads.
    const names = (text) =>
      ['No file is there', './files/a.svg', 'brand.picture'].every((part) =>
        text.includes(part),
      );
    const answerOf = async () => {
      const answer = await fetch(live.origin + base);
      return { status: answer.status, text: await answer.text() };
    };
    // The host can load the page once more for the last edit (#604).
    let page;
    try {
      await until(async () => {
        await page?.close();
        page = null;
        ({ page } = await open(browser, live.origin + base));
        return !names(await page.evaluate(refusal));
      }, `${host.name} development: a page that names no refused image`);
      fs.rmSync(path.join(host.root, PICTURE));
      await until(async () => {
        const { status, text } = await answerOf();
        if (status === 500 && names(text)) return true;
        if (names(await page.evaluate(refusal))) return true;
        await page.goto(live.origin + base);
        return false;
      }, `${host.name} development: the name of the image that is gone`);
    } finally {
      await page?.close();
    }
    host.write(PICTURE, IMAGE);
    await until(
      async () => (await answerOf()).status === 200,
      `${host.name} development: an answer after the image is back`,
    );
    await shows({ font }, 'the image that is back');
  } finally {
    await live.stop();
  }
  row('a font and an image, with an asset prefix and in development', started);

  started = performance.now();
  reset();
  host.write('second/src/index.js', 'export {};\n');
  runIn(host, 'second.mjs', SECOND);
  runIn(host, 'two-systems.mjs', AT_RUN_TIME(host.design));
  host.write(
    'src/Extra.jsx',
    extra(host.design, {
      before:
        "import { recipes as others } from '../second/generated/design.js';",
      props: ', others.tag()',
    }),
  );
  const mixed = await refusalOf(host);
  for (const part of [
    'PMS_GENERATED_ARTIFACT_MISMATCH',
    'second/generated/design.js',
    'src/Extra.jsx',
  ])
    assert.ok(mixed.includes(part), `${host.name}: no ${part} in ${mixed}`);
  row('a page with two design systems is refused', started);

  started = performance.now();
  reset();
  const accepted = Object.entries(ACCEPTED);
  for (const [extension, style] of accepted)
    host.write(
      `src/from-${extension}.${extension}`,
      moduleOf(host.design, extension, style),
    );
  host.write(
    'src/Extra.jsx',
    `${accepted.map(([one]) => `import ${one.toUpperCase()} from './from-${one}.${one}';`).join('\n')}
export default function Extra() { return <div>${accepted.map(([one]) => `<${one.toUpperCase()} />`).join('')}</div>; }
`,
  );
  await host.build();
  const formats = await host.start();
  try {
    const live = await open(browser, formats.origin + base);
    const found = await live.page.evaluate(
      (asked) =>
        asked.map(([extension, [property]]) => {
          const element = document.querySelector(`#from-${extension}`);
          return element && getComputedStyle(element)[property];
        }),
      accepted,
    );
    await live.page.close();
    assert.deepEqual(
      found,
      accepted.map(([, [, , value]]) => value),
      `${host.name}: a module of each extension`,
    );
  } finally {
    await formats.stop();
  }
  row('a module of each accepted extension', started);

  started = performance.now();
  reset();
  for (const format of FORMATS) {
    const use = `import { props } from '../.pandamstyle/${host.design}';`;
    host.write(
      `src/View.${format}`,
      format.endsWith('ts')
        ? `${use}\nexport const own: unknown = props();\n`
        : `<script>\n${use}\n</script>\n\n# {title}\n\n<p {...props()}>{{ text }}</p>\n`,
    );
  }
  // A bundler can stop at the first file, so each build imports the others.
  let left = FORMATS;
  while (left.length > 0) {
    host.write(
      'src/Extra.jsx',
      extra(host.design, {
        before: left.map((format) => `import './View.${format}';`).join('\n'),
      }),
    );
    const text = await refusalOf(host);
    const next = left.filter((format) => !named(text, format));
    assert.ok(next.length < left.length, `${host.name}: ${text}`);
    left = next;
  }
  row('a file of another format is named', started);

  // Turbopack picks the files by a rule of its own. It reads MDX without a plugin.
  if (host.mdx) {
    started = performance.now();
    reset();
    for (const [file, text] of Object.entries(host.mdx)) host.write(file, text);
    const shown = `import { props } from '../.pandamstyle/${host.design}';`;
    host.write(
      'docs/Guide.mdx',
      `# Guide\n\nUse \`${shown}\` here.\n\n\`\`\`js\n${shown}\n\`\`\`\n`,
    );
    // Below a root, a page that does not import the module is no source.
    host.write('src/Guide.mdx', '# Guide\n');
    host.write(
      'src/Extra.jsx',
      extra(host.design, {
        before: "import '../docs/Guide.mdx';\nimport './Guide.mdx';",
      }),
    );
    await host.build();
    row(
      'a page outside the roots shows the path, another is below one',
      started,
    );
  }
  reset();
}
