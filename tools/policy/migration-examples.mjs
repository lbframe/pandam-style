/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// CE-02.2 (#47) executable migration examples (note AC3, Appendix B).
//
//   node tools/policy/migration-examples.mjs [--examples <file>]
//     [--alpha1 <closure>] [--alpha2 <closure>] [--ce021 <pack dir>]
//     [--candidate <closure>]
//
// Runs every example of a file through the public Project Service: its `before`
// against its baseline compiler, then what the same input gives now (`ce022` or
// `now`) and its `after` against this workspace's built compiler (`yarn build`
// first). The file is ce022-migrations/examples.json, or with --examples
// version-changes/examples.json (#77), both in
// packages/compiler/__tests__/pandamstyle/fixtures.
//
//   --alpha1  an installed Alpha 1 closure, such as `<store>/closure` of the
//             CE-00.3 baseline store (read only); its @pandamstyle tree must
//             equal the alpha1 epoch manifest, or the tool exits 2
//   --alpha2  a directory whose node_modules/@pandamstyle holds core and
//             compiler of the published 0.1.0-alpha.2; both trees must equal
//             `baselines.alpha2` of the example file, or the tool exits 2
//   --ce021   a CE-02.1 candidate pack directory (`archive.mjs candidate-pack
//             --dest <dir>` run at the CE-02.1 head); its candidate.json must
//             name the CE-02.1 commit below, or the tool exits 2
//
//   --candidate  a directory with an installed @pandamstyle/compiler, which runs
//             in the place of the workspace build: package-qualification.js gives
//             the one of its archives
//
// A baseline that is not given is skipped loudly: each of its checks is
// reported with `skipped` and the reason. Prints JSON; exits 1 on any failed
// check, 0 otherwise.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileTreeDigest } from '../baselines/archive.mjs';

const REPO = path.resolve(new URL('../..', import.meta.url).pathname);
// The CE-02.1 head on main: the merge of #132 (CE-02.1 PR B).
const CE021_COMMIT = 'b1b2ab49e22dca5c97d8a4ff715d9e2525ec4905';

const argv = process.argv.slice(2);
const arg = (name) => {
  const index = argv.indexOf(name);
  return index < 0 ? null : argv[index + 1];
};
const EXAMPLES = path.resolve(
  arg('--examples') ??
    path.join(
      REPO,
      'packages/compiler/__tests__/pandamstyle/fixtures/ce022-migrations/examples.json',
    ),
);
const libOf = (closure) =>
  path.join(closure, 'node_modules/@pandamstyle/compiler/lib/index.mjs');

function alpha1Lib(closure) {
  if (closure == null) return { skipped: 'no --alpha1 closure given' };
  const manifest = JSON.parse(
    fs.readFileSync(
      path.join(
        REPO,
        'benchmarks/core-evolution/epochs/alpha1/manifest.v1.json',
      ),
      'utf8',
    ),
  );
  const expected = manifest.closure.installedPandamstyle.sha256;
  const actual = fileTreeDigest(
    path.join(closure, 'node_modules/@pandamstyle'),
  ).sha256;
  if (actual !== expected) {
    process.stderr.write(
      `--alpha1 is not the recorded alpha1 closure: @pandamstyle tree ${actual}, manifest ${expected}\n`,
    );
    process.exit(2);
  }
  return { lib: libOf(closure), identity: `alpha1 tree ${actual}` };
}

function alpha2Lib(closure, expected) {
  if (closure == null) return { skipped: 'no --alpha2 closure given' };
  for (const [name, digest] of Object.entries(expected ?? {})) {
    const actual = fileTreeDigest(
      path.join(closure, 'node_modules/@pandamstyle', name),
    ).sha256;
    if (actual !== digest) {
      process.stderr.write(
        `--alpha2 is not the published 0.1.0-alpha.2: ${name} tree ${actual}, recorded ${digest}\n`,
      );
      process.exit(2);
    }
  }
  return { lib: libOf(closure), identity: `alpha2 ${expected?.compiler}` };
}

function ce021Lib(pack) {
  if (pack == null) return { skipped: 'no --ce021 pack directory given' };
  const { commit } = JSON.parse(
    fs.readFileSync(path.join(pack, 'candidate.json'), 'utf8'),
  );
  if (commit !== CE021_COMMIT) {
    process.stderr.write(
      `--ce021 packs ${commit}, not the CE-02.1 head ${CE021_COMMIT}\n`,
    );
    process.exit(2);
  }
  return { lib: libOf(path.join(pack, 'closure')), identity: commit };
}

const record = JSON.parse(fs.readFileSync(EXAMPLES, 'utf8'));
const baselines = {
  alpha1: alpha1Lib(arg('--alpha1') && path.resolve(arg('--alpha1'))),
  alpha2: alpha2Lib(
    arg('--alpha2') && path.resolve(arg('--alpha2')),
    record.baselines?.alpha2,
  ),
  ce021: ce021Lib(arg('--ce021') && path.resolve(arg('--ce021'))),
};
const installed = arg('--candidate');
const candidate = {
  lib:
    installed == null
      ? path.join(REPO, 'packages/compiler/lib/index.mjs')
      : libOf(path.resolve(installed)),
  identity: installed == null ? 'workspace build' : 'installed archive',
};

const pageOf = (calls, imports = 'create, token', prelude = '') =>
  [
    `import { ${imports} } from '../generated/design.pandamstyle';`,
    ...(prelude === '' ? [] : [prelude]),
    ...calls.map((call, i) => `export const s${i} = ${call};`),
    '',
  ].join('\n');

const libs = new Map();
async function load(lib) {
  if (!libs.has(lib)) libs.set(lib, await import(pathToFileURL(lib).href));
  return libs.get(lib);
}

/** A JSON definition, with `{ "$token": path }` for the mark of `token()`. */
function revive(value, token) {
  if (value == null || typeof value !== 'object') return value;
  if (typeof value.$token === 'string') return token(value.$token);
  if (Array.isArray(value)) return value.map((item) => revive(item, token));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, revive(item, token)]),
  );
}

/** One project through the Project Service: { ok, diagnostics, css }. */
async function run(lib, input) {
  const { propertyDomains = null, page = [], tokens = null } = input;
  const compiler = await load(lib);
  const { token } = await load(path.join(path.dirname(lib), 'config.mjs'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ce022-migration-'));
  const definition = revive(
    {
      ...record.definition,
      ...input.definition,
      tokens: { ...record.definition.tokens, ...(tokens ?? {}) },
      ...(propertyDomains == null ? {} : { propertyDomains }),
    },
    token,
  );
  fs.mkdirSync(path.join(root, 'src'));
  fs.writeFileSync(
    path.join(root, 'src/page.js'),
    pageOf(page, input.imports, input.prelude),
  );
  for (const [name, text] of Object.entries(input.files ?? {}))
    fs.writeFileSync(path.join(root, 'src', name), text);
  let session;
  const diagnosticsOf = (list) =>
    (list ?? []).map((d) => ({
      code: d.code,
      rule: d.rule,
      reason: d.context?.reason ?? null,
      canonical: d.context?.canonical,
      candidates: d.context?.candidates ?? null,
    }));
  try {
    session = compiler.createProjectSession({
      rootDir: root,
      definition,
      roots: ['src'],
      outDir: path.join(root, 'generated'),
      designSystemFile: 'design.pandamstyle.js',
      ...(input.engineOptions == null
        ? {}
        : { engineOptions: input.engineOptions }),
    });
    const init = await session.initialize();
    const validation = await session.validate(init.revision);
    if (validation.ok) await session.compile(init.revision);
    const file = path.join(root, 'generated/styles.css');
    const css = fs.existsSync(file)
      ? fs.readFileSync(file, 'utf8').split('\n').slice(1).join('\n')
      : null;
    return {
      ok: validation.ok,
      diagnostics: diagnosticsOf(validation.diagnostics),
      css: validation.ok ? css : null,
    };
  } catch (error) {
    // A refused configuration is an error with a code and a rule of its own.
    if (error.code != null && !Array.isArray(error.diagnostics))
      return { ok: false, diagnostics: diagnosticsOf([error]), css: null };
    if (!Array.isArray(error.diagnostics)) throw error;
    return {
      ok: false,
      diagnostics: diagnosticsOf(error.diagnostics),
      css: null,
    };
  } finally {
    await session?.close?.();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

/** The declared variables of the tokens, and the rules below them. */
function partsOf(css) {
  const [, block = ''] = /^:root, [^{\n]*\{([^\n]*)\}\n/.exec(css) ?? [];
  return [
    block.split(/;(?=--|$)/).filter(Boolean),
    css.replace(/^:root, [^\n]*\n/, ''),
  ];
}

/** The checks of one expectation against one outcome. */
function checksOf(step, expect, outcome, baselineCss) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ step, name, ok, detail });
  if (expect.accepted === true) {
    add('accepted', outcome.ok, outcome.diagnostics);
  }
  if (expect.code != null) {
    const match = outcome.diagnostics.find(
      (d) =>
        d.code === expect.code &&
        (expect.rule == null || d.rule === expect.rule),
    );
    add(
      `refused ${expect.code} / ${expect.rule ?? 'any rule'}`,
      !outcome.ok && match != null,
      outcome.diagnostics,
    );
    if (expect.reason != null) {
      add(`reason ${expect.reason}`, match?.reason === expect.reason, match);
    }
    if (expect.canonical !== undefined) {
      add(
        `canonical ${JSON.stringify(expect.canonical)}`,
        match?.canonical === expect.canonical,
        match,
      );
    }
    if (expect.candidates != null) {
      add(
        `candidates ${expect.candidates.join(', ')}`,
        JSON.stringify(match?.candidates) === JSON.stringify(expect.candidates),
        match?.candidates,
      );
    }
  }
  for (const text of expect.cssContains ?? []) {
    add(
      `css contains ${text}`,
      outcome.css?.includes(text) === true,
      outcome.css,
    );
  }
  for (const text of expect.cssNotContains ?? []) {
    add(
      `css lacks ${text}`,
      outcome.css != null && !outcome.css.includes(text),
      outcome.css,
    );
  }
  if (expect.cssOrder != null) {
    // Atomic rules of one weight and one property: the later one wins.
    const places = expect.cssOrder.map((text) => outcome.css?.indexOf(text));
    add(
      `css order ${expect.cssOrder.join(' < ')}`,
      places.every((at, i) => at >= 0 && (i === 0 || at > places[i - 1])),
      outcome.css,
    );
  }
  if (expect.cssDeclarationUsesToken != null) {
    const { property, tokenValue } = expect.cssDeclarationUsesToken;
    const variable = new RegExp(
      `(--[\\w-]+):${tokenValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[;}]`,
    ).exec(outcome.css ?? '')?.[1];
    add(
      `${property} uses the variable of the ${tokenValue} token`,
      variable != null &&
        outcome.css.includes(`{${property}:var(${variable})}`),
      outcome.css,
    );
  }
  for (const [asked, wanted, name] of [
    [expect.cssEqualsBaseline, true, 'css equal to the baseline'],
    [expect.cssDiffersFromBaseline, false, 'css differs from the baseline'],
  ]) {
    if (!asked) continue;
    if (baselineCss === undefined) {
      checks.push({ step, name, skipped: 'baseline not run' });
    } else {
      // Since #76 a variable that nothing reads is not declared: the others
      // and all rules are the ones of the baseline.
      const [variables, rules] = partsOf(outcome.css ?? '');
      const [before, baselineRules] = partsOf(baselineCss);
      add(
        name,
        outcome.css != null &&
          (rules === baselineRules &&
            variables.every((variable) => before.includes(variable))) ===
            wanted,
        { baseline: baselineCss, css: outcome.css },
      );
    }
  }
  return checks;
}

/**
 * The component of `record.component`: as it was, and as it is now. Only the
 * files that an author writes are here. The compiler writes the others again.
 */
async function componentResults() {
  const { before, after, files, changed, rules } = record.component;
  const at = (name) => path.resolve(path.dirname(EXAMPLES), name);
  const expected = fs.readFileSync(at(rules), 'utf8');
  const checks = [];
  const add = (step, name, ok, detail) =>
    checks.push({ step, name, ok, detail });
  const read = (side, file) => fs.readFileSync(path.join(at(side), file));
  const differing = files.filter(
    (file) => !read(before, file).equals(read(after, file)),
  );
  add(
    'after',
    changed.length === 0
      ? 'nothing has to change'
      : `changes ${changed.join(', ')}`,
    JSON.stringify(differing) === JSON.stringify(changed),
    differing,
  );
  for (const [step, side, { lib, skipped }] of [
    ['before', before, baselines.alpha1],
    ['before', before, baselines.alpha2],
    ['now', before, candidate],
    ['after', after, candidate],
  ]) {
    if (skipped != null) {
      checks.push({ step, name: 'baseline', skipped });
      continue;
    }
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-component-'));
    let session;
    try {
      for (const file of files) {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), read(side, file));
      }
      // The definition imports the config helpers of the compiler that runs it.
      const scope = path.join(root, 'node_modules/@pandamstyle');
      fs.mkdirSync(scope, { recursive: true });
      const compilerRoot = path.dirname(path.dirname(lib));
      for (const name of ['compiler', 'core'])
        fs.symlinkSync(
          path.join(path.dirname(compilerRoot), name),
          path.join(scope, name),
        );
      const definitionFile = path.join(root, 'design.pandamstyle.config.js');
      const { default: definition } = await import(
        pathToFileURL(definitionFile).href
      );
      const compiler = await load(lib);
      session = compiler.createProjectSession({
        rootDir: root,
        definition,
        roots: ['src'],
      });
      const { revision } = await session.initialize();
      const { ok, diagnostics } = await session.validate(revision);
      add(
        step,
        'no diagnostic',
        ok && diagnostics.length === 0,
        diagnostics.map(({ code, message }) => ({ code, message })),
      );
      if (!ok) continue;
      await session.compile(revision);
      const css = fs
        .readFileSync(path.join(root, '.pandamstyle/styles.css'), 'utf8')
        .split('\n')
        .slice(1)
        .filter((line) => !/^[^{]*\{--[\w-]+:/.test(line))
        .join('\n');
      add(step, 'the rules of 0.1.0-alpha.1', css === expected, css);
    } finally {
      await session?.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
  return { id: 'component', baseline: 'alpha1', checks };
}

async function main() {
  const results = [];
  if (record.component != null) results.push(await componentResults());
  for (const example of record.examples) {
    const baseline = baselines[example.baseline];
    const checks = [];
    let baselineCss;
    if (baseline.skipped != null) {
      checks.push({
        step: 'before',
        name: 'baseline',
        skipped: baseline.skipped,
      });
    } else {
      const before = await run(baseline.lib, example.before);
      checks.push(...checksOf('before', example.before.expect, before));
      baselineCss = before.css ?? undefined;
    }
    const step = example.now == null ? 'ce022' : 'now';
    const same = await run(candidate.lib, {
      ...example.before,
      ...example[step],
    });
    checks.push(...checksOf(step, example[step].expect, same, baselineCss));
    if (example.after != null) {
      const after = await run(candidate.lib, {
        ...example.before,
        propertyDomains: null,
        ...example.after,
      });
      checks.push(
        ...checksOf(
          `after (${example.after.role})`,
          example.after.expect,
          after,
          baselineCss,
        ),
      );
    }
    results.push({
      id: example.id,
      baseline: example.baseline,
      baselineIdentity: baseline.identity ?? null,
      checks,
    });
  }
  const failed = results.flatMap((r) =>
    r.checks.filter((c) => c.ok === false).map((c) => ({ id: r.id, ...c })),
  );
  const skipped = results.flatMap((r) =>
    r.checks
      .filter((c) => c.skipped != null)
      .map((c) => `${r.id} ${c.step}: ${c.skipped}`),
  );
  const passed = results.reduce(
    (n, r) => n + r.checks.filter((c) => c.ok === true).length,
    0,
  );
  process.stdout.write(
    `${JSON.stringify({ candidate: candidate.identity, examples: results.length, passed, failed: failed.length, skipped, failures: failed, results }, null, 2)}\n`,
  );
  if (skipped.length > 0) {
    process.stderr.write(
      `SKIPPED (baseline not given): ${skipped.join('; ')}\n`,
    );
  }
  process.exitCode = failed.length === 0 ? 0 : 1;
}

main().catch((error) => {
  process.stderr.write(`${error?.stack ?? error}\n`);
  process.exitCode = 2;
});
