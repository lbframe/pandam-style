/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What the installed packages answer, for the removal gate (removal-gate.js).
 * It is copied into the consumer, so that each import resolves to the installed
 * archive, and prints one line of JSON.
 */

async function main() {
  const { specifiers, options } = JSON.parse(process.argv[2]);

  const names = {};
  // Node 23 and later add 'module.exports' to a CommonJS module.
  for (const specifier of specifiers)
    names[specifier] = Object.keys(await import(specifier))
      .filter((name) => name !== 'module.exports')
      .sort();

  const { createProjectSession } = await import('@pandamstyle/compiler');
  const { withPandamStyle } = await import('@pandamstyle/next');
  const definition = { systemId: 'removal-gate@1', tokens: {} };
  const project = { definition, roots: ['./src'], outDir: './removal-gate' };

  async function engineOption(name, value) {
    const session = createProjectSession({
      ...project,
      projectId: 'removal-gate',
      rootDir: process.cwd(),
      engineOptions: { [name]: value },
    });
    await session.close();
  }

  /** The name that the refusal of an option gives, or null if it is accepted. */
  async function refusedName(option, value) {
    const [owner, name] = option.split('.');
    if (!['engineOptions', 'withPandamStyle'].includes(owner))
      throw new Error(`no probe for the option ${option}`);
    try {
      if (owner === 'engineOptions') await engineOption(name, value);
      else withPandamStyle({ ...project, backend: 'webpack', [name]: value });
    } catch (error) {
      const refusal = error?.diagnostics?.find(
        ({ code }) => code === 'PMS_UNSUPPORTED_FEATURE',
      );
      // Any other error is no refusal of this option.
      return refusal?.context?.option ?? null;
    }
    return null;
  }

  // Without this, a session that refuses everything would pass each option.
  await engineOption('propertyValidationMode', 'throw');

  const refused = [];
  for (const { option, value } of options)
    refused.push({ option, value, refused: await refusedName(option, value) });

  const { OPERATION_BINDINGS, PLANNED_OPERATIONS } = await import(
    '@pandamstyle/compiler/agent/client'
  );
  const operations = Object.keys(OPERATION_BINDINGS)
    .filter((name) => !PLANNED_OPERATIONS.includes(name))
    .sort();

  process.stdout.write(
    `${JSON.stringify({ names, options: refused, operations })}\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
