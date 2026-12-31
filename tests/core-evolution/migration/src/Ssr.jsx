/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Head } from './Document.jsx';
import { create, props, token } from './ds.js';

// The two documents of the `ssr` reference. A server renders `SsrApp`, and
// entry-client.jsx hydrates it; the module of the second route is loaded only
// when that route is shown.

const styles = create({
  body: {
    margin: token('spacing.zero'),
    fontFamily: token('fontFamilies.base'),
    fontSize: token('fontSizes.lead'),
    lineHeight: token('lineHeights.base'),
    color: token('colors.ink'),
    backgroundColor: token('colors.canvas'),
  },
  masthead: {
    position: 'sticky',
    top: token('spacing.zero'),
    display: 'flex',
    alignItems: 'center',
    gap: token('spacing.xl'),
    height: token('sizes.masthead'),
    paddingInline: [token('spacing.xl')],
    backgroundColor: token('colors.paper'),
    boxShadow: token('shadows.masthead'),
  },
  brand: {
    fontWeight: token('fontWeights.bold'),
    color: 'inherit',
    textDecorationLine: 'none',
  },
  tabs: { display: 'flex', gap: token('spacing.sm') },
  tab: {
    padding: [token('spacing.snug'), token('spacing.md')],
    borderRadius: token('radii.control'),
    color: 'inherit',
    textDecorationLine: 'none',
    backgroundColor: { currentPage: token('colors.wash') },
    fontWeight: { currentPage: token('fontWeights.strong') },
    $use: ['$resource', 'focusRing'],
  },
  cards: {
    display: 'grid',
    gridTemplateColumns: ['$resource', 'cards'],
    gap: token('spacing.lg'),
    margin: token('spacing.zero'),
    padding: token('spacing.xl'),
    listStyleType: 'none',
  },
  card: {
    minHeight: token('sizes.cell'),
    padding: token('spacing.lg'),
    borderRadius: token('radii.card'),
    backgroundColor: token('colors.paper'),
    boxShadow: token('shadows.card'),
  },
});

function Tab({ current, href, testId, children }) {
  return (
    <a
      {...props(styles.tab)}
      aria-current={current ? 'page' : undefined}
      data-testid={testId}
      href={href}
    >
      {children}
    </a>
  );
}

/** The document of one route. `entry` is the script that hydrates it. */
export function SsrApp({ path, title, Main, entry }) {
  const home = path === '/';
  const id = (name) => (home ? name : undefined);
  return (
    <html lang="en">
      <Head entry={entry} scripts title={title} />
      <body {...props(styles.body)}>
        <div data-testid="root" id="root">
          <header {...props(styles.masthead)} data-testid={id('masthead')}>
            <a {...props(styles.brand)} data-testid={id('brand')} href="/">
              Catalog
            </a>
            <nav {...props(styles.tabs)} aria-label="Sections">
              <Tab current={home} href="/" testId={id('tab-home')}>
                Home
              </Tab>
              <Tab current={!home} href="/settings" testId={id('tab-settings')}>
                Settings
              </Tab>
            </nav>
          </header>
          <Main />
        </div>
      </body>
    </html>
  );
}

function Home() {
  return (
    <main data-testid="home">
      <ul {...props(styles.cards)} data-testid="cards">
        <li {...props(styles.card)} data-testid="card-1">
          First
        </li>
        <li {...props(styles.card)}>Second</li>
        <li {...props(styles.card)}>Third</li>
        <li {...props(styles.card)}>Fourth</li>
      </ul>
    </main>
  );
}

export const home = { title: 'SSR first paint reference', Main: Home };
