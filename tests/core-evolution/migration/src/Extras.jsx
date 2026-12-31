/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Head } from './Document.jsx';
import { create, patterns, props, recipes, themes, token } from './ds.js';

// `app-shell` and `forms` have no shadow, gradient, theme, pattern or conditional
// token. This page holds one of each for the edits of the incremental session.
// It is compared with no reference.

const cardStack = patterns.stack({ gap: token('spacing.xs') });

const styles = create({
  card: {
    padding: token('spacing.lg'),
    backgroundColor: token('colors.tint'),
    boxShadow: ['$resource', 'raised'],
  },
  band: { height: token('sizes.dot'), backgroundImage: ['$resource', 'sheen'] },
});

export function Extras() {
  return (
    <html lang="en">
      <Head title="Extras" />
      <body {...props(recipes.page({ surface: 'paper' }))}>
        <section {...props(themes.dusk, cardStack, styles.card)}>
          <div {...props(styles.band)} />
        </section>
      </body>
    </html>
  );
}
