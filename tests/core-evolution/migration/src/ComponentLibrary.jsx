/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Head } from './Document.jsx';
import { create, props, recipes, themes, token } from './ds.js';

const styles = create({
  body: {
    margin: token('spacing.zero'),
    fontFamily: token('fontFamilies.base'),
    fontSize: token('fontSizes.md'),
    lineHeight: token('lineHeights.base'),
    color: token('colors.ink'),
  },
  gallery: {
    display: 'grid',
    gap: token('spacing.xl'),
    padding: token('spacing.xl'),
  },
  row: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: token('spacing.md'),
  },
  dark: {
    padding: token('spacing.lg'),
    borderRadius: token('radii.card'),
    color: token('colors.sidebar'),
    backgroundColor: token('colors.ink'),
  },
});
const card = recipes.card({});

function Button({ tone, size, testId, children }) {
  return (
    <button
      {...props(recipes.libraryButton({ tone, size }))}
      data-testid={testId}
      type="button"
    >
      {children}
    </button>
  );
}

function Badge({ tone, testId, children }) {
  return (
    <span {...props(recipes.badge({ tone }))} data-testid={testId}>
      {children}
    </span>
  );
}

export function ComponentLibrary() {
  return (
    <html lang="en">
      <Head title="Component library reference" />
      <body {...props(styles.body)}>
        <main {...props(styles.gallery)} data-testid="gallery">
          <section {...props(styles.row)} aria-label="Buttons">
            <Button testId="btn-primary-md">Primary</Button>
            <Button testId="btn-secondary-md" tone="secondary">
              Secondary
            </Button>
            <Button size="sm" testId="btn-primary-sm">
              Small
            </Button>
            <Button testId="btn-danger-md" tone="danger">
              Remove
            </Button>
          </section>
          <section {...props(styles.row)} aria-label="Badges">
            <Badge testId="badge-neutral">Draft</Badge>
            <Badge testId="badge-success" tone="success">
              Live
            </Badge>
            <Badge testId="badge-warning" tone="warning">
              Expiring
            </Badge>
          </section>
          <article {...props(card.root)} data-testid="card">
            <header {...props(card.header)} data-testid="card-header">
              <h2 {...props(card.title)}>Usage</h2>
              <Badge>Monthly</Badge>
            </header>
            <div {...props(card.body)} data-testid="card-body">
              The card recipe has header, body and footer slots.
            </div>
            <footer {...props(card.footer)}>
              <Button size="sm" tone="secondary">
                Details
              </Button>
            </footer>
          </article>
          <section
            {...props(themes.dark, styles.dark)}
            data-testid="theme-dark"
          >
            <Button testId="btn-primary-dark">Primary on dark</Button>
          </section>
        </main>
      </body>
    </html>
  );
}
