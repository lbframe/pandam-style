/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Head } from './Document.jsx';
import { create, props, token } from './ds.js';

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

function Document({ title, home, children }) {
  const id = (name) => (home ? name : undefined);
  return (
    <html lang="en">
      <Head title={title} />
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
          {children}
        </div>
      </body>
    </html>
  );
}

export function SsrHome() {
  return (
    <Document home title="SSR first paint reference">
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
    </Document>
  );
}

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

export function SsrSettings() {
  return (
    <Document title="SSR lazy route reference">
      <main {...props(settings.main)} data-testid="settings">
        <section {...props(settings.panel)} data-testid="settings-panel">
          <h1 {...props(settings.title)}>Settings</h1>
          <p {...props(settings.hint)} data-testid="settings-hint">
            Changes apply to every device signed in to this account.
          </p>
        </section>
      </main>
    </Document>
  );
}
