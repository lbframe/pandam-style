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
    fontFamily: token('fontFamilies.prose'),
    fontSize: token('fontSizes.prose'),
    lineHeight: token('lineHeights.prose'),
    color: token('colors.prose'),
    backgroundColor: token('colors.paper'),
    textRendering: 'optimizeLegibility',
  },
  hero: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: token('spacing.lg'),
    padding: [token('spacing.section'), token('spacing.xl')],
    textAlign: 'center',
    backgroundImage: {
      base: ['$resource', 'hero'],
      print: ['$resource', 'plain'],
    },
  },
  eyebrow: {
    margin: token('spacing.zero'),
    fontSize: token('fontSizes.dense'),
    fontWeight: token('fontWeights.strong'),
    letterSpacing: token('letterSpacings.eyebrow'),
    textTransform: 'uppercase',
  },
  heroTitle: {
    margin: token('spacing.zero'),
    maxWidth: token('sizes.title-measure'),
    fontSize: {
      base: token('fontSizes.display'),
      compact: token('fontSizes.display-compact'),
    },
    lineHeight: token('lineHeights.display'),
    textWrap: 'balance',
  },
  heroLede: {
    margin: token('spacing.zero'),
    maxWidth: token('sizes.measure'),
    textWrap: 'pretty',
  },
  cta: {
    display: { base: 'inline-block', print: 'none' },
    padding: [token('spacing.md'), token('spacing.xl')],
    borderRadius: token('radii.pill'),
    color: token('colors.paper'),
    backgroundColor: {
      base: token('colors.accent'),
      hover: token('colors.accentHover'),
    },
    textDecorationLine: 'none',
    _focusVisible: {
      outlineWidth: token('borderWidths.ring'),
      outlineStyle: 'solid',
      outlineColor: token('colors.accent'),
      outlineOffset: '3px',
    },
  },
  article: {
    maxWidth: { base: token('sizes.measure'), print: 'none' },
    marginInline: ['auto'],
    padding: [token('spacing.xxl'), token('spacing.xl')],
  },
  heading: {
    fontSize: token('fontSizes.heading'),
    scrollMarginTop: token('spacing.section'),
    breakAfter: { print: 'avoid' },
  },
  prose: { hyphens: 'auto', fontFeatureSettings: ['$resource', 'text'] },
  steps: {
    paddingInlineStart: token('spacing.xl'),
    listStyleType: 'decimal',
  },
  step: {
    _marker: {
      fontWeight: token('fontWeights.strong'),
      color: token('colors.accent'),
    },
  },
  quote: {
    marginInline: [token('spacing.zero')],
    paddingInlineStart: token('spacing.lg'),
    borderInlineStartWidth: token('borderWidths.bar'),
    borderInlineStartStyle: 'solid',
    borderInlineStartColor: token('colors.infoLine'),
    fontStyle: 'italic',
    breakInside: { print: 'avoid' },
  },
  columns: {
    columnCount: { base: 2, compact: 1 },
    columnGap: token('spacing.xxl'),
    columnRuleWidth: token('borderWidths.hairline'),
    columnRuleStyle: 'solid',
    columnRuleColor: token('colors.rule'),
    hyphens: 'auto',
  },
  code: {
    overflowX: 'auto',
    padding: token('spacing.lg'),
    borderRadius: token('radii.control'),
    fontFamily: token('fontFamilies.code'),
    fontSize: token('fontSizes.md'),
    whiteSpace: 'pre',
    tabSize: 2,
    backgroundColor: token('colors.quiet'),
  },
  link: {
    color: { base: token('colors.link'), visited: token('colors.visited') },
    textDecorationLine: 'underline',
    textDecorationThickness: '1px',
    textUnderlineOffset: '3px',
  },
  footer: {
    padding: token('spacing.xl'),
    textAlign: 'center',
    color: token('colors.muted'),
  },
});

const CODE = `create({
  card: { padding: token('spacing.md') },
})`;

export function Content() {
  return (
    <html lang="en">
      <Head title="Content and marketing reference" />
      <body {...props(styles.body)}>
        <header {...props(styles.hero)} data-testid="hero">
          <p {...props(styles.eyebrow)}>Release notes</p>
          <h1 {...props(styles.heroTitle)} data-testid="hero-title">
            Static styles that an agent can reason about
          </h1>
          <p {...props(styles.heroLede)} data-testid="hero-lede">
            Every value comes from a finite vocabulary, so the stylesheet that
            ships is the stylesheet that was reviewed.
          </p>
          <a {...props(styles.cta)} data-testid="cta" href="#start">
            Get started
          </a>
        </header>
        <article {...props(styles.article)} data-testid="article">
          <h2 {...props(styles.heading)}>What changed</h2>
          <p {...props(styles.prose)} data-testid="article-body">
            Compilation now records every design value it emits. Reviewers
            compare the record with the design system definition instead of
            reading generated files, and the comparison fails when a value has
            no authorized source.
          </p>
          <ol {...props(styles.steps)} data-testid="steps">
            <li {...props(styles.step)}>Declare the vocabulary.</li>
            <li {...props(styles.step)}>Compose it in components.</li>
            <li {...props(styles.step)}>Ship the static stylesheet.</li>
          </ol>
          <blockquote {...props(styles.quote)} data-testid="quote">
            <p>Constraints are cheaper to review than conventions.</p>
          </blockquote>
          <p {...props(styles.columns)} data-testid="columns">
            Multi-column text keeps long reference material readable on wide
            screens. It flows from one column to the next without manual breaks,
            and collapses to a single column when the viewport becomes narrow.
            Hyphenation and balanced line breaks keep the right edge even.
          </p>
          <pre {...props(styles.code)} data-testid="code">
            {CODE}
          </pre>
          <a {...props(styles.link)} data-testid="inline-link" href="#more">
            Read the full migration guide
          </a>
        </article>
        <footer {...props(styles.footer)}>
          <small>Example content for layout tests.</small>
        </footer>
      </body>
    </html>
  );
}
