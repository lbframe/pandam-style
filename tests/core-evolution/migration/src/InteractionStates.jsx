/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Head } from './Document.jsx';
import { create, markers, props, token } from './ds.js';

const styles = create({
  body: {
    margin: token('spacing.zero'),
    fontFamily: token('fontFamilies.base'),
    fontSize: token('fontSizes.md'),
    lineHeight: token('lineHeights.base'),
    color: token('colors.ink'),
    userSelect: 'none',
  },
  matrix: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: token('spacing.md'),
    padding: token('spacing.xl'),
  },
  control: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: token('spacing.sm'),
    minWidth: token('sizes.cell'),
    minHeight: {
      base: token('sizes.control'),
      touchOnly: token('sizes.touch-target'),
    },
    paddingInline: [token('spacing.lg')],
    borderWidth: token('borderWidths.hairline'),
    borderStyle: 'solid',
    borderColor: {
      base: token('colors.control'),
      moreContrast: {
        base: token('colors.ink'),
        invalid: token('colors.danger'),
        // Without it, `disabled` under forced-colors is weaker.
        forcedColors: {
          invalid: token('colors.danger'),
          disabled: token('colors.systemGray'),
        },
      },
      invalid: token('colors.danger'),
      forcedColors: { disabled: token('colors.systemGray') },
    },
    borderRadius: token('radii.control'),
    color: {
      base: token('colors.ink'),
      invalid: token('colors.danger'),
      forcedColors: { disabled: token('colors.systemGray') },
    },
    backgroundColor: {
      base: token('colors.paper'),
      hover: token('colors.wash'),
      touchOnly: { hover: token('colors.paper') },
    },
    cursor: { base: 'pointer', busy: 'progress', disabled: 'not-allowed' },
    opacity: { disabled: token('opacities.disabled') },
    transform: {
      active: token('transforms.pressed'),
      // `:active` is stronger than `:disabled` alone.
      nativeDisabled: { active: 'none' },
    },
    transitionProperty: 'backgroundColor',
    transitionDuration: {
      base: token('durations.quick'),
      reducedMotion: token('durations.instant'),
    },
    _focusVisible: {
      outlineWidth: token('borderWidths.focus'),
      outlineStyle: 'solid',
      outlineColor: {
        base: token('colors.accent'),
        forcedColors: token('colors.systemHighlight'),
      },
      outlineOffset: '2px',
    },
  },
  busy: {
    width: token('sizes.busy'),
    height: token('sizes.busy'),
    borderWidth: token('borderWidths.focus'),
    borderStyle: 'solid',
    borderColor: 'currentColor',
    borderInlineEndColor: 'transparent',
    borderRadius: token('radii.round'),
    animationName: ['$resource', 'spin'],
    animationDuration: {
      base: token('durations.spin'),
      reducedMotion: token('durations.spinReduced'),
    },
    animationTimingFunction: token('easings.steady'),
    animationIterationCount: 'infinite',
  },
  error: { margin: token('spacing.zero'), color: token('colors.danger') },
  menu: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: token('sizes.cell-key'),
    padding: token('spacing.xs'),
    borderWidth: token('borderWidths.hairline'),
    borderStyle: 'solid',
    borderColor: token('colors.frame'),
    borderRadius: token('radii.menu'),
  },
  menuItem: {
    padding: [token('spacing.snug'), token('spacing.sm')],
    borderStyle: 'none',
    borderRadius: token('radii.small'),
    textAlign: 'start',
    backgroundColor: {
      base: 'transparent',
      focusVisible: token('colors.wash'),
    },
    cursor: 'default',
    _focusVisible: {
      outlineWidth: token('borderWidths.focus'),
      outlineStyle: 'solid',
      outlineColor: {
        base: token('colors.accent'),
        forcedColors: token('colors.systemHighlight'),
      },
      outlineOffset: '-2px',
    },
  },
  switch: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: token('spacing.sm'),
    cursor: 'pointer',
  },
  switchInput: {
    position: 'absolute',
    width: token('sizes.hidden'),
    height: token('sizes.hidden'),
    overflow: 'hidden',
    clipPath: ['$resource', 'away'],
    whiteSpace: 'nowrap',
  },
  switchTrack: {
    width: token('sizes.switch-width'),
    height: token('sizes.icon-md'),
    borderRadius: token('radii.pill'),
    backgroundColor: {
      base: token('colors.control'),
      peerChecked: {
        base: token('colors.accent'),
        forcedColors: token('colors.systemHighlight'),
      },
    },
    _peerFocusVisible: {
      outlineWidth: token('borderWidths.focus'),
      outlineStyle: 'solid',
      outlineColor: token('colors.accent'),
      outlineOffset: '2px',
    },
  },
  selectable: {
    margin: token('spacing.zero'),
    userSelect: 'text',
    cursor: 'text',
  },
});

function MenuItem({ index, children }) {
  return (
    <button
      {...props(styles.menuItem)}
      data-testid={`menu-item-${index}`}
      role="menuitem"
      tabIndex={index === 1 ? 0 : -1}
      type="button"
    >
      {children}
    </button>
  );
}

export function InteractionStates() {
  return (
    <html lang="en">
      <Head title="Interaction states reference" />
      <body {...props(styles.body)}>
        <main {...props(styles.matrix)} data-testid="matrix">
          <button
            {...props(styles.control)}
            data-testid="control-rest"
            type="button"
          >
            Rest
          </button>
          <button
            {...props(styles.control)}
            data-testid="control-pointer"
            type="button"
          >
            Pointer
          </button>
          <button
            {...props(styles.control)}
            data-testid="control-keyboard"
            type="button"
          >
            Keyboard
          </button>
          <button
            {...props(styles.control)}
            aria-describedby="error-text"
            aria-invalid="true"
            data-testid="control-error"
            type="button"
          >
            Error
          </button>
          <button
            {...props(styles.control)}
            aria-busy="true"
            aria-disabled="true"
            data-testid="control-loading"
            type="button"
          >
            <span
              {...props(styles.busy)}
              aria-hidden="true"
              data-testid="busy-indicator"
            />
            Loading
          </button>
          <button
            {...props(styles.control)}
            data-testid="control-disabled"
            disabled
            type="button"
          >
            Disabled
          </button>
          <p {...props(styles.error)} data-testid="error-text" id="error-text">
            The value is required.
          </p>
          <div
            {...props(styles.menu)}
            aria-label="Actions"
            data-testid="menu"
            role="menu"
          >
            <MenuItem index={1}>Open</MenuItem>
            <MenuItem index={2}>Rename</MenuItem>
            <MenuItem index={3}>Delete</MenuItem>
          </div>
          <label {...props(styles.switch)} data-testid="switch">
            <input
              {...props(markers.switch, styles.switchInput)}
              data-testid="switch-input"
              role="switch"
              type="checkbox"
            />
            <span
              {...props(styles.switchTrack)}
              aria-hidden="true"
              data-testid="switch-track"
            />
            Notifications
          </label>
          <p {...props(styles.selectable)} data-testid="selectable">
            Selectable text for copy and paste.
          </p>
        </main>
      </body>
    </html>
  );
}
