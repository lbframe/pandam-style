/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Head } from './Document.jsx';
import { create, patterns, props, recipes, token } from './ds.js';

const formStack = patterns.stack({ gap: token('spacing.lg') });
const fieldStack = patterns.stack({ gap: token('spacing.xs') });

const styles = create({
  form: { maxWidth: token('sizes.form'), padding: token('spacing.xl') },
  title: { margin: token('spacing.zero'), fontSize: token('fontSizes.xl') },
  field: {
    margin: token('spacing.zero'),
    padding: token('spacing.zero'),
    borderStyle: 'none',
    minInlineSize: token('sizes.zero'),
  },
  label: { fontWeight: token('fontWeights.strong') },
  input: {
    minHeight: {
      base: token('sizes.control'),
      coarsePointer: token('sizes.touch-target'),
    },
    paddingInline: token('spacing.sm'),
    borderWidth: token('borderWidths.hairline'),
    borderStyle: 'solid',
    // `.input` under prefers-contrast is weaker than :hover and aria-invalid.
    borderColor: {
      base: token('colors.control'),
      hover: token('colors.controlHover'),
      invalid: token('colors.danger'),
      moreContrast: {
        base: token('colors.ink'),
        hover: token('colors.controlHover'),
        invalid: token('colors.danger'),
        // Without it, prefers-contrast is stronger than forced-colors.
        forcedColors: { invalid: token('colors.systemMark') },
      },
      forcedColors: { invalid: token('colors.systemMark') },
    },
    borderRadius: token('radii.control'),
    // `font: inherit`, and what this shorthand resets.
    fontFamily: 'inherit',
    fontSize: 'inherit',
    fontWeight: 'inherit',
    lineHeight: 'inherit',
    fontStyle: 'inherit',
    fontVariantLigatures: 'inherit',
    fontVariantCaps: 'inherit',
    fontVariantNumeric: 'inherit',
    fontVariantEastAsian: 'inherit',
    fontVariantAlternates: 'inherit',
    fontVariantPosition: 'inherit',
    fontStretch: 'inherit',
    fontOpticalSizing: 'inherit',
    fontKerning: 'inherit',
    fontFeatureSettings: 'inherit',
    fontVariationSettings: 'inherit',
    color: { base: 'inherit', disabled: token('colors.muted') },
    backgroundColor: {
      base: token('colors.paper'),
      readOnly: token('colors.quiet'),
      disabled: token('colors.quiet'),
    },
    caretColor: token('colors.accent'),
    accentColor: token('colors.accent'),
    cursor: { disabled: 'not-allowed' },
    userSelect: { readOnly: 'all' },
    _placeholder: { color: token('colors.muted'), opacity: 1 },
    $use: ['$resource', 'focusRing'],
  },
  code: {
    fontFamily: token('fontFamilies.code'),
    letterSpacing: token('letterSpacings.code'),
  },
  textarea: {
    minHeight: {
      base: token('sizes.textarea'),
      coarsePointer: token('sizes.touch-target'),
    },
    paddingBlock: token('spacing.sm'),
    resize: 'vertical',
  },
  error: {
    margin: token('spacing.zero'),
    color: token('colors.danger'),
    overflowWrap: 'anywhere',
  },
  file: {
    _fileButton: {
      marginInlineEnd: token('spacing.sm'),
      paddingBlock: token('spacing.xs'),
      paddingInline: token('spacing.sm'),
      borderWidth: token('borderWidths.hairline'),
      borderStyle: 'solid',
      borderColor: token('colors.control'),
      borderRadius: token('radii.control'),
      backgroundColor: token('colors.quiet'),
      cursor: 'pointer',
    },
  },
  check: {
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: token('sizes.check'),
    gap: token('spacing.sm'),
    cursor: 'pointer',
  },
  checkbox: {
    width: token('sizes.checkbox'),
    height: token('sizes.checkbox'),
    margin: token('spacing.zero'),
    accentColor: token('colors.accent'),
  },
  actions: { display: 'flex', flexWrap: 'wrap', gap: token('spacing.sm') },
  spinner: {
    width: token('sizes.icon-xs'),
    height: token('sizes.icon-xs'),
    borderWidth: token('borderWidths.focus'),
    borderStyle: 'solid',
    borderColor: 'currentColor',
    borderTopColor: 'transparent',
    borderRadius: token('radii.round'),
    animationName: ['$resource', 'spin'],
    animationDuration: {
      base: token('durations.spin'),
      reducedMotion: token('durations.spinReduced'),
    },
    animationTimingFunction: token('easings.steady'),
    animationIterationCount: 'infinite',
  },
});

function Field({ name, id, label, children }) {
  return (
    <div {...props(fieldStack, styles.field)} data-testid={`field-${name}`}>
      <label {...props(styles.label)} htmlFor={id}>
        {label}
      </label>
      {children}
    </div>
  );
}

export function Forms() {
  return (
    <html lang="en">
      <Head title="Forms reference" />
      <body {...props(recipes.page({ surface: 'paper' }))}>
        <form
          {...props(formStack, styles.form)}
          aria-labelledby="form-title"
          data-testid="form"
          noValidate
        >
          <h1 {...props(styles.title)} id="form-title">
            Account details
          </h1>
          <Field id="name" label="Display name" name="name">
            <input
              {...props(styles.input)}
              data-testid="input-name"
              id="name"
              name="name"
              placeholder="Your name"
            />
          </Field>
          <Field id="email" label="Email address" name="email">
            <input
              {...props(styles.input)}
              aria-describedby="email-error"
              aria-invalid="true"
              data-testid="input-email"
              defaultValue="not-an-address"
              id="email"
              name="email"
              type="email"
            />
            <p
              {...props(styles.error)}
              data-testid="email-error"
              id="email-error"
            >
              Enter an address in the form name@domain.
            </p>
          </Field>
          <Field id="code" label="Recovery code" name="code">
            <input
              {...props(styles.input, styles.code)}
              data-testid="input-code"
              defaultValue="7Q4M-2KX9-LP3D"
              id="code"
              name="code"
              readOnly
            />
          </Field>
          <Field id="notes" label="Notes" name="notes">
            <textarea
              {...props(styles.input, styles.textarea)}
              data-testid="input-notes"
              id="notes"
              name="notes"
              rows="3"
            />
          </Field>
          <Field id="avatar" label="Avatar" name="file">
            <input
              {...props(styles.file)}
              data-testid="input-file"
              id="avatar"
              name="avatar"
              type="file"
            />
          </Field>
          <label {...props(styles.check)} data-testid="check">
            <input
              {...props(styles.checkbox)}
              data-testid="input-check"
              name="terms"
              type="checkbox"
            />
            I accept the terms
          </label>
          <fieldset
            {...props(fieldStack, styles.field)}
            data-testid="fieldset-disabled"
            disabled
          >
            <legend {...props(styles.label)}>Plan</legend>
            <select
              {...props(styles.input)}
              data-testid="select-plan"
              name="plan"
            >
              <option>Standard</option>
            </select>
          </fieldset>
          <div {...props(styles.actions)}>
            <button
              {...props(recipes.button({}))}
              data-testid="submit"
              type="submit"
            >
              Save
            </button>
            <button
              {...props(recipes.button({}))}
              aria-busy="true"
              aria-disabled="true"
              data-testid="busy"
              type="button"
            >
              <span
                {...props(styles.spinner)}
                aria-hidden="true"
                data-testid="spinner"
              />
              Saving
            </button>
            <button
              {...props(recipes.button({}))}
              data-testid="disabled"
              disabled
              type="button"
            >
              Delete
            </button>
          </div>
        </form>
      </body>
    </html>
  );
}
