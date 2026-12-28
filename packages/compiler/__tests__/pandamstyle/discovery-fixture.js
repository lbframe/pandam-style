/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { compiler, request } = require('./agent-helpers');

async function openDiscoveryFixture(definition, sources, sessionOptions = {}) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pms-discovery-'));
  const src = path.join(rootDir, 'src');
  const write = (file, content) => {
    if (
      file
        .split('/')
        .some(
          (part) =>
            !part || part === '.' || part === '..' || part.includes('\\'),
        )
    )
      throw new Error(
        'Expected a file relative to the fixture source directory',
      );
    const target = path.join(src, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  };
  let session;
  const close = async () => {
    try {
      await session?.close();
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  };
  try {
    fs.mkdirSync(src);
    for (const [file, content] of Object.entries(sources)) write(file, content);
    session = compiler.createPublicProjectSession({
      rootDir,
      roots: [src],
      outDir: path.join(rootDir, 'generated'),
      definition,
      ...sessionOptions,
    });
    const binding = await compiler.createAgentBinding({
      session,
      initialize: true,
    });
    const capability = binding.mintCapability({ grants: ['consult'] });
    return {
      rootDir,
      write,
      session,
      binding,
      close,
      dispatch(operation, input, extra) {
        return binding.dispatch(request(operation, input, extra), {
          capability,
        });
      },
      async revision() {
        return (await session.current()).revision;
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { openDiscoveryFixture };
