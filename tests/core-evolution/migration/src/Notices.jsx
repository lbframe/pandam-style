/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Head } from './Document.jsx';
import { create, props, recipes, token } from './ds.js';

const styles = create({
  body: {
    margin: token('spacing.zero'),
    fontFamily: token('fontFamilies.base'),
    fontSize: token('fontSizes.md'),
    lineHeight: token('lineHeights.base'),
    color: token('colors.ink'),
  },
  page: {
    display: 'grid',
    gap: token('spacing.lg'),
    maxWidth: token('sizes.measure'),
    padding: token('spacing.xl'),
  },
  icon: {
    width: token('sizes.icon-sm'),
    height: token('sizes.icon-sm'),
    marginBlockStart: token('spacing.hair'),
    fill: 'currentColor',
  },
  text: {
    margin: token('spacing.zero'),
    whiteSpace: 'pre-line',
    overflowWrap: 'break-word',
  },
  dismiss: {
    width: token('sizes.dismiss'),
    height: token('sizes.dismiss'),
    padding: token('spacing.zero'),
    borderStyle: 'none',
    borderRadius: token('radii.control'),
    color: 'inherit',
    backgroundColor: 'transparent',
    cursor: 'pointer',
    _focusVisible: {
      outlineWidth: token('borderWidths.focus'),
      outlineStyle: 'solid',
      outlineColor: 'currentColor',
      outlineOffset: '1px',
    },
  },
  empty: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: token('spacing.sm'),
    padding: [token('spacing.xxl'), token('spacing.lg')],
    borderWidth: token('borderWidths.hairline'),
    borderStyle: 'dashed',
    borderColor: token('colors.edge'),
    borderRadius: token('radii.card'),
    textAlign: 'center',
  },
  emptyIcon: {
    width: token('sizes.icon-md'),
    height: token('sizes.icon-md'),
    fill: token('colors.muted'),
  },
  emptyTitle: {
    margin: token('spacing.zero'),
    fontSize: token('fontSizes.title'),
    textWrap: 'balance',
  },
  emptyText: {
    margin: token('spacing.zero'),
    maxWidth: token('sizes.empty-measure'),
    color: token('colors.muted'),
    textWrap: 'pretty',
  },
  emptyAction: { cursor: 'pointer' },
  skeleton: {
    display: 'grid',
    gap: token('spacing.sm'),
    margin: token('spacing.zero'),
    padding: token('spacing.zero'),
    listStyleType: 'none',
  },
  skeletonRow: {
    height: token('sizes.icon-sm'),
    borderRadius: token('radii.small'),
    backgroundColor: {
      base: token('colors.rule'),
      forcedColors: token('colors.systemGray'),
    },
    animationName: { base: ['$resource', 'shimmer'], reducedMotion: 'none' },
    animationDuration: token('durations.shimmer'),
    animationDirection: 'alternate',
    animationIterationCount: 'infinite',
  },
});

const LOST = `The connection was lost.
Retrying in 10 seconds.
Changes are kept on this device.`;

export function Notices() {
  return (
    <html lang="en">
      <Head title="Notices and empty states reference" />
      <body {...props(styles.body)}>
        <main {...props(styles.page)}>
          <div
            {...props(recipes.notice({ tone: 'info' }))}
            data-testid="notice-info"
            role="status"
          >
            <svg {...props(styles.icon)} aria-hidden="true" viewBox="0 0 16 16">
              <circle cx="8" cy="8" r="7" />
            </svg>
            <p {...props(styles.text)}>
              A new version is available. It installs the next time the
              application starts.
            </p>
            <button
              {...props(styles.dismiss)}
              aria-label="Dismiss"
              data-testid="notice-dismiss"
              type="button"
            >
              ×
            </button>
          </div>
          <div
            {...props(recipes.notice({ tone: 'danger' }))}
            data-testid="notice-danger"
            role="alert"
          >
            <svg {...props(styles.icon)} aria-hidden="true" viewBox="0 0 16 16">
              <path d="M8 1l7 14H1z" />
            </svg>
            <p {...props(styles.text)}>{LOST}</p>
          </div>
          <section
            {...props(styles.empty)}
            aria-labelledby="empty-title"
            data-testid="empty"
          >
            <svg
              {...props(styles.emptyIcon)}
              aria-hidden="true"
              data-testid="empty-icon"
              viewBox="0 0 16 16"
            >
              <path d="M2 4h12v8H2z" />
            </svg>
            <h2 {...props(styles.emptyTitle)} id="empty-title">
              Nothing here yet
            </h2>
            <p {...props(styles.emptyText)} data-testid="empty-text">
              Items you create appear in this list. Start with a template or
              import an existing file.
            </p>
            <button
              {...props(styles.emptyAction)}
              data-testid="empty-action"
              type="button"
            >
              Create an item
            </button>
          </section>
          <ul
            {...props(styles.skeleton)}
            aria-busy="true"
            aria-label="Loading items"
            data-testid="skeleton"
          >
            <li {...props(styles.skeletonRow)} />
            <li {...props(styles.skeletonRow)} />
            <li {...props(styles.skeletonRow)} />
          </ul>
        </main>
      </body>
    </html>
  );
}
