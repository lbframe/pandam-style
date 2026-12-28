/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Head } from './Document.jsx';
import { create, props, recipes, token } from './ds.js';

const styles = create({
  root: { margin: token('spacing.zero'), height: token('sizes.full') },
  body: { height: token('sizes.full') },
  shell: {
    display: 'grid',
    gridTemplateColumns: {
      base: ['$resource', 'shell'],
      narrow: ['$resource', 'shell-rail'],
    },
    gridTemplateRows: ['$resource', 'shell-rows'],
    height: token('sizes.viewport'),
    overflow: 'hidden',
  },
  titlebar: {
    gridColumn: '1 / -1',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingInline: token('spacing.md'),
    borderBottomWidth: token('borderWidths.hairline'),
    borderBottomStyle: 'solid',
    borderBottomColor: token('colors.line'),
    userSelect: 'none',
  },
  titlebarDrag: { WebkitAppRegion: 'drag' },
  titlebarName: { fontWeight: token('fontWeights.strong') },
  titlebarAction: { cursor: 'pointer' },
  titlebarNoDrag: { WebkitAppRegion: 'no-drag' },
  sidebar: {
    display: 'flex',
    flexDirection: 'column',
    gap: token('spacing.xs'),
    padding: token('spacing.sm'),
    overflowY: 'auto',
    overscrollBehavior: 'contain',
    backgroundColor: token('colors.sidebar'),
    borderInlineEndWidth: token('borderWidths.hairline'),
    borderInlineEndStyle: 'solid',
    borderInlineEndColor: token('colors.line'),
  },
  navItem: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: { narrow: 'center' },
    gap: token('spacing.sm'),
    minHeight: {
      base: token('sizes.nav-item'),
      coarsePointer: token('sizes.touch-target'),
    },
    paddingInline: token('spacing.sm'),
    borderRadius: token('radii.control'),
    color: 'inherit',
    textDecorationLine: 'none',
    cursor: 'pointer',
    backgroundColor: {
      hover: token('colors.navHover'),
      currentPage: token('colors.navCurrent'),
    },
    fontWeight: { currentPage: token('fontWeights.strong') },
    _focusVisible: {
      outlineWidth: token('borderWidths.focus'),
      outlineStyle: 'solid',
      outlineColor: token('colors.accent'),
      outlineOffset: '2px',
    },
    _forcedColors: {
      _currentPage: {
        outlineWidth: token('borderWidths.hairline'),
        outlineStyle: 'solid',
        outlineColor: token('colors.systemText'),
      },
    },
  },
  navIcon: {
    flex: 'none',
    width: token('sizes.icon-xs'),
    height: token('sizes.icon-xs'),
    fill: 'currentColor',
  },
  navLabel: {
    display: { narrow: 'none' },
    flex: [1, 1, '0%'],
    minWidth: token('sizes.zero'),
    textOverflow: 'ellipsis',
  },
  navCount: {
    display: { narrow: 'none' },
    fontSize: token('fontSizes.sm'),
  },
  presence: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: token('spacing.snug'),
    marginBlockStart: 'auto',
    fontSize: token('fontSizes.sm'),
  },
  presenceDot: {
    width: token('sizes.dot'),
    height: token('sizes.dot'),
    borderRadius: token('radii.round'),
    backgroundColor: {
      base: token('colors.online'),
      forcedColors: token('colors.systemText'),
    },
    animation: {
      base: [
        {
          animationName: ['$resource', 'pulse'],
          animationDuration: token('durations.pulse'),
          animationIterationCount: 'infinite',
        },
      ],
      reducedMotion: 'none',
    },
  },
  content: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: token('sizes.zero'),
    overflow: 'auto',
    scrollbarGutter: 'stable',
  },
  toolbar: {
    position: 'sticky',
    top: token('spacing.zero'),
    zIndex: token('zIndices.sticky'),
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBlock: token('spacing.md'),
    paddingInline: token('spacing.lg'),
    backgroundColor: token('colors.canvas'),
  },
  pageTitle: { margin: token('spacing.zero'), fontSize: token('fontSizes.lg') },
  primaryAction: {
    cursor: 'pointer',
    transform: { active: token('transforms.pressed') },
  },
  feed: {
    margin: token('spacing.zero'),
    paddingTop: token('spacing.zero'),
    paddingInline: token('spacing.lg'),
    paddingBottom: token('spacing.lg'),
  },
  feedItem: {
    minHeight: token('sizes.feed-item'),
    borderBottomWidth: token('borderWidths.hairline'),
    borderBottomStyle: 'solid',
    borderBottomColor: token('colors.line'),
  },
  toastRegion: {
    position: 'fixed',
    insetBlockEnd: token('spacing.lg'),
    insetInlineEnd: token('spacing.lg'),
    zIndex: token('zIndices.toast'),
  },
  toast: {
    margin: token('spacing.zero'),
    maxWidth: token('sizes.toast'),
    paddingBlock: token('spacing.sm'),
    paddingInline: token('spacing.md'),
    borderRadius: token('radii.control'),
    color: token('colors.paper'),
    backgroundColor: token('colors.ink'),
  },
});

const FEED = [
  'First',
  'Second',
  'Third',
  'Fourth',
  'Fifth',
  'Sixth',
  'Seventh',
  'Eighth',
  'Ninth',
  'Tenth',
  'Eleventh',
  'Twelfth',
];

function NavIcon({ d, testId }) {
  return (
    <svg
      {...props(styles.navIcon)}
      aria-hidden="true"
      data-testid={testId}
      viewBox="0 0 16 16"
    >
      <path d={d} />
    </svg>
  );
}

function NavItem({ name, current, icon, iconId, label, labelId, count }) {
  return (
    <a
      {...props(styles.navItem)}
      aria-current={current ? 'page' : undefined}
      data-testid={`nav-${name}`}
      href={`#${name}`}
    >
      <NavIcon d={icon} testId={iconId} />
      <span {...props(styles.navLabel)} data-testid={labelId}>
        {label}
      </span>
      {count == null ? null : (
        <span {...props(styles.navCount)} data-testid="nav-count">
          {count}
        </span>
      )}
    </a>
  );
}

export function AppShell() {
  return (
    <html lang="en" {...props(styles.root)}>
      <Head title="Application shell reference" />
      <body {...props(recipes.page({ surface: 'canvas' }), styles.body)}>
        <div {...props(styles.shell)} data-testid="shell">
          <header
            {...props(styles.titlebar, styles.titlebarDrag)}
            data-testid="titlebar"
          >
            <span {...props(styles.titlebarName)} data-testid="titlebar-name">
              Workspace
            </span>
            <button
              {...props(styles.titlebarAction, styles.titlebarNoDrag)}
              data-testid="titlebar-action"
              type="button"
            >
              Settings
            </button>
          </header>
          <nav
            {...props(styles.sidebar)}
            aria-label="Primary"
            data-testid="sidebar"
          >
            <NavItem
              count={12}
              current
              icon="M2 4h12v8H2z"
              iconId="nav-icon"
              label="Inbox"
              name="inbox"
            />
            <NavItem
              icon="M2 3h5l1 2h6v8H2z"
              label="Projects with a deliberately long navigation label"
              labelId="nav-label-long"
              name="projects"
            />
            <NavItem
              icon="M2 3h12v3H2zM3 6h10v7H3z"
              label="Archive"
              name="archive"
            />
            <span {...props(styles.presence)} data-testid="presence">
              <span {...props(styles.presenceDot)} data-testid="presence-dot" />
              Online
            </span>
          </nav>
          <main {...props(styles.content)} data-testid="content" tabIndex={-1}>
            <div {...props(styles.toolbar)} data-testid="toolbar">
              <h1 {...props(styles.pageTitle)}>Inbox</h1>
              <button
                {...props(styles.primaryAction)}
                data-testid="primary-action"
                type="button"
              >
                New item
              </button>
            </div>
            <ol {...props(styles.feed)} data-testid="feed">
              {FEED.map((name) => (
                <li {...props(styles.feedItem)} key={name}>
                  {name} item
                </li>
              ))}
            </ol>
          </main>
          <div
            {...props(styles.toastRegion)}
            aria-live="polite"
            data-testid="toast-region"
            role="status"
          >
            <p {...props(styles.toast)} data-testid="toast">
              Saved
            </p>
          </div>
        </div>
      </body>
    </html>
  );
}
