/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// The package qualification removes a package `npm ls` reports extraneous
// only when the consumer's lockfile proves it is an orphan of
// platform-skipped optional packages. Every other extraneous package must
// stay a failure.

const {
  classifyOptionalOrphans,
  matchesPlatformList,
  platformMismatch,
  resolveLocation,
} = require('../optional-orphans.js');

const LINUX_X64 = { os: 'linux', cpu: 'x64', libc: 'glibc' };

// The wasm part of the external consumer's lockfile on 2026-12-05 (Vite
// 8.3.1 with rolldown 1.2.19, Next 16.3.8 with sharp 0.35.6, Rspack 2.2.8),
// with the packages npm left on disk.
const OBSERVED = {
  '': { dependencies: { vite: '8.3.1', sharp: '0.35.6', '@rspack/core': '1' } },
  'node_modules/vite': { dependencies: { rolldown: '~1.2.9' } },
  'node_modules/rolldown': {
    optionalDependencies: { '@rolldown/binding-wasm32-wasi': '1.2.19' },
  },
  'node_modules/sharp': {
    optionalDependencies: {
      '@img/sharp-freebsd-wasm32': '0.35.6',
      '@img/sharp-webcontainers-wasm32': '0.35.6',
    },
  },
  'node_modules/@rspack/core': {
    optionalDependencies: { '@rspack/binding-wasm32-wasi': '2.2.8' },
  },
  'node_modules/tslib': {},
  'node_modules/@img/sharp-freebsd-wasm32': {
    optional: true,
    os: ['freebsd'],
    dependencies: { '@img/sharp-wasm32': '0.35.6' },
  },
  'node_modules/@img/sharp-webcontainers-wasm32': {
    optional: true,
    cpu: ['wasm32'],
    dependencies: { '@img/sharp-wasm32': '0.35.6' },
  },
  'node_modules/@img/sharp-wasm32': {
    optional: true,
    dependencies: { '@emnapi/runtime': '^1.11.3' },
  },
  'node_modules/@rspack/binding-wasm32-wasi': {
    optional: true,
    cpu: ['wasm32'],
    dependencies: {
      '@emnapi/core': '1.11.3',
      '@emnapi/runtime': '1.11.3',
      '@napi-rs/wasm-runtime': '1.1.6',
    },
  },
  'node_modules/@napi-rs/wasm-runtime': {
    optional: true,
    dependencies: { '@tybys/wasm-util': '^0.10.3' },
    peerDependencies: { '@emnapi/core': '^1.7.1', '@emnapi/runtime': '^1.7.1' },
  },
  'node_modules/@emnapi/core': {
    optional: true,
    dependencies: { tslib: '^2.4.0' },
  },
  'node_modules/@emnapi/runtime': {
    optional: true,
    dependencies: { tslib: '^2.4.0' },
  },
  'node_modules/@rolldown/binding-wasm32-wasi': {
    optional: true,
    cpu: ['wasm32'],
    dependencies: {
      '@emnapi/runtime': '2.0.0-beta.2',
      '@napi-rs/wasm-runtime': '1.2.6',
    },
  },
  'node_modules/@rolldown/binding-wasm32-wasi/node_modules/@emnapi/runtime': {
    optional: true,
    dependencies: { tslib: '^2.4.0' },
  },
  'node_modules/@rolldown/binding-wasm32-wasi/node_modules/@napi-rs/wasm-runtime':
    {
      optional: true,
      dependencies: { '@tybys/wasm-util': '^0.10.3' },
      peerDependencies: { '@emnapi/runtime': '^1.7.1 || 2.0.0-beta.2' },
    },
  'node_modules/@tybys/wasm-util': {
    optional: true,
    dependencies: { tslib: '^2.4.0' },
  },
};
const ON_DISK = [
  'node_modules/vite',
  'node_modules/rolldown',
  'node_modules/sharp',
  'node_modules/@rspack/core',
  'node_modules/tslib',
  'node_modules/@img/sharp-wasm32',
  'node_modules/@emnapi/runtime',
  'node_modules/@tybys/wasm-util',
];

function classify(packages, onDisk, platform = LINUX_X64) {
  const result = classifyOptionalOrphans({
    packages,
    isInstalled: (location) => onDisk.includes(location),
    platform,
  });
  return {
    ...result,
    orphanList: [...result.orphans.keys()].sort(),
    skippedList: [...result.skipped.keys()].sort(),
  };
}

/** A copy of the observed graph with one entry replaced or added. */
function withEntry(location, entry) {
  return { ...OBSERVED, [location]: entry };
}

describe('the observed consumer', () => {
  test('its three orphans are proven, with their dependents', () => {
    const result = classify(OBSERVED, ON_DISK);
    expect(result.orphanList).toEqual([
      'node_modules/@emnapi/runtime',
      'node_modules/@img/sharp-wasm32',
      'node_modules/@tybys/wasm-util',
    ]);
    // Shared by the Rspack and the rolldown wasm bindings' runtimes.
    expect(result.orphans.get('node_modules/@tybys/wasm-util')).toEqual({
      dependents: [
        'node_modules/@napi-rs/wasm-runtime',
        'node_modules/@rolldown/binding-wasm32-wasi/node_modules/@napi-rs/wasm-runtime',
      ],
    });
    // The rolldown binding resolves its own nested runtime, not this one;
    // one dependent is itself an orphan.
    expect(result.orphans.get('node_modules/@emnapi/runtime')).toEqual({
      dependents: [
        'node_modules/@img/sharp-wasm32',
        'node_modules/@napi-rs/wasm-runtime',
        'node_modules/@rspack/binding-wasm32-wasi',
      ],
    });
    expect(
      result.skipped.get('node_modules/@rspack/binding-wasm32-wasi'),
    ).toEqual({
      platform: { field: 'cpu', required: ['wasm32'], found: 'x64' },
    });
    expect(result.skipped.get('node_modules/@napi-rs/wasm-runtime')).toEqual({
      dependents: ['node_modules/@rspack/binding-wasm32-wasi'],
    });
  });

  test('before rolldown 1.2.19, @tybys/wasm-util had one skipped parent and npm removed it', () => {
    const packages = { ...OBSERVED };
    for (const location of Object.keys(packages))
      if (location.startsWith('node_modules/@rolldown/'))
        delete packages[location];
    packages['node_modules/rolldown'] = {};
    const result = classify(
      packages,
      ON_DISK.filter(
        (location) => location !== 'node_modules/@tybys/wasm-util',
      ),
    );
    expect(result.orphanList).toEqual([
      'node_modules/@emnapi/runtime',
      'node_modules/@img/sharp-wasm32',
    ]);
    expect(result.skippedList).toContain('node_modules/@tybys/wasm-util');
  });

  test('on a matching platform nothing is skipped, so nothing is an orphan', () => {
    const result = classify(OBSERVED, ON_DISK, {
      os: 'freebsd',
      cpu: 'wasm32',
      libc: undefined,
    });
    expect(result.skippedList).toEqual([]);
    expect(result.orphanList).toEqual([]);
  });
});

describe('an extraneous package that is not an orphan stays a failure', () => {
  test('a package absent from the lockfile', () => {
    const result = classify(OBSERVED, [...ON_DISK, 'node_modules/stray']);
    expect(result.orphans.has('node_modules/stray')).toBe(false);
  });

  test('a package the lockfile does not mark optional', () => {
    const result = classify(
      withEntry('node_modules/@tybys/wasm-util', {
        dependencies: { tslib: '^2.4.0' },
      }),
      ON_DISK,
    );
    expect(result.orphans.has('node_modules/@tybys/wasm-util')).toBe(false);
  });

  test('a package an installed package depends on', () => {
    const result = classify(
      withEntry('node_modules/rolldown', {
        dependencies: { '@tybys/wasm-util': '^0.10.3' },
        optionalDependencies: { '@rolldown/binding-wasm32-wasi': '1.2.19' },
      }),
      ON_DISK,
    );
    expect(result.orphans.has('node_modules/@tybys/wasm-util')).toBe(false);
    // Unrelated orphans keep their proof.
    expect(result.orphans.has('node_modules/@img/sharp-wasm32')).toBe(true);
  });

  test.each(['dependencies', 'devDependencies', 'optionalDependencies'])(
    'a package the consumer root lists in %s',
    (group) => {
      const result = classify(
        withEntry('', {
          ...OBSERVED[''],
          [group]: { '@tybys/wasm-util': '0.10.5' },
        }),
        ON_DISK,
      );
      expect(result.orphans.has('node_modules/@tybys/wasm-util')).toBe(false);
    },
  );

  test('a package whose absent parent matches the platform', () => {
    // Absent for another reason (a failed or pruned install): no proof.
    const result = classify(
      withEntry('node_modules/@rolldown/binding-wasm32-wasi', {
        ...OBSERVED['node_modules/@rolldown/binding-wasm32-wasi'],
        cpu: ['x64'],
      }),
      ON_DISK,
    );
    expect(result.orphans.has('node_modules/@tybys/wasm-util')).toBe(false);
  });

  test('a package whose absent parent is not optional', () => {
    const result = classify(
      withEntry('node_modules/@rolldown/binding-wasm32-wasi', {
        ...OBSERVED['node_modules/@rolldown/binding-wasm32-wasi'],
        optional: undefined,
        dev: true,
      }),
      ON_DISK,
    );
    expect(result.orphans.has('node_modules/@tybys/wasm-util')).toBe(false);
  });

  test('a package nothing in the lockfile depends on', () => {
    const result = classify(
      withEntry('node_modules/lonely', { optional: true }),
      [...ON_DISK, 'node_modules/lonely'],
    );
    expect(result.orphans.has('node_modules/lonely')).toBe(false);
  });

  test('a cycle with no platform mismatch proves nothing', () => {
    const packages = {
      '': {},
      'node_modules/a': { optional: true, dependencies: { b: '1' } },
      'node_modules/b': { optional: true, dependencies: { a: '1', c: '1' } },
      'node_modules/c': { optional: true },
    };
    const result = classify(packages, ['node_modules/c']);
    expect(result.skippedList).toEqual([]);
    expect(result.orphanList).toEqual([]);
  });
});

describe('npm platform lists', () => {
  test.each([
    [undefined, 'linux', true],
    [['linux'], 'linux', true],
    [['darwin', 'linux'], 'linux', true],
    [['freebsd'], 'linux', false],
    ['freebsd', 'linux', false],
    [['any'], 'linux', true],
    [['!win32'], 'linux', true],
    [['!linux'], 'linux', false],
    [['!win32', 'darwin'], 'linux', false],
    [['glibc'], undefined, false],
  ])('%j against %j is %j', (list, value, expected) => {
    expect(matchesPlatformList(list, value)).toBe(expected);
  });

  test('libc is applied on Linux only', () => {
    const entry = { os: ['linux', 'darwin'], libc: ['musl'] };
    expect(platformMismatch(entry, LINUX_X64)).toEqual({
      field: 'libc',
      required: ['musl'],
      found: 'glibc',
    });
    expect(
      platformMismatch(entry, { os: 'darwin', cpu: 'arm64', libc: undefined }),
    ).toBe(null);
  });
});

test('a dependency resolves to the nearest lockfile location', () => {
  const from =
    'node_modules/@rolldown/binding-wasm32-wasi/node_modules/@napi-rs/wasm-runtime';
  expect(resolveLocation(OBSERVED, from, '@emnapi/runtime')).toBe(
    'node_modules/@rolldown/binding-wasm32-wasi/node_modules/@emnapi/runtime',
  );
  expect(resolveLocation(OBSERVED, from, '@tybys/wasm-util')).toBe(
    'node_modules/@tybys/wasm-util',
  );
  expect(resolveLocation(OBSERVED, from, 'absent')).toBe(null);
});
