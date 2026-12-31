/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { create, props, token } from './ds.js';

// The page of route.css, which the reference loads with this route only.
const settings = create({
  main: {
    display: 'flex',
    justifyContent: 'center',
    padding: [token('spacing.xxl'), token('spacing.xl')],
  },
  panel: {
    boxSizing: 'border-box',
    width: token('sizes.full'),
    maxWidth: token('sizes.panel'),
    padding: token('spacing.xl'),
    borderRadius: token('radii.card'),
    backgroundColor: token('colors.paper'),
  },
  title: {
    margin: [token('spacing.zero'), token('spacing.zero'), token('spacing.sm')],
    fontSize: token('fontSizes.xl'),
  },
  hint: { margin: token('spacing.zero'), color: token('colors.muted') },
});

function Settings() {
  return (
    <main {...props(settings.main)} data-testid="settings">
      <section {...props(settings.panel)} data-testid="settings-panel">
        <h1 {...props(settings.title)}>Settings</h1>
        <p {...props(settings.hint)} data-testid="settings-hint">
          Changes apply to every device signed in to this account.
        </p>
      </section>
    </main>
  );
}

export const route = { title: 'SSR lazy route reference', Main: Settings };
