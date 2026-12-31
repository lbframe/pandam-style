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
    padding: token('spacing.xl'),
    fontFamily: token('fontFamilies.base'),
    fontSize: token('fontSizes.lead'),
    lineHeight: token('lineHeights.prose'),
    color: token('colors.ink'),
  },
  card: {
    position: 'relative',
    maxWidth: token('sizes.card'),
    marginBlockEnd: token('spacing.lg'),
    paddingBlock: [token('spacing.lg')],
    paddingInlineStart: token('spacing.xl'),
    paddingInlineEnd: token('spacing.section'),
    borderInlineStartWidth: token('borderWidths.bar'),
    borderInlineStartStyle: 'solid',
    borderInlineStartColor: token('colors.accent'),
    borderStartEndRadius: token('radii.card'),
    borderEndEndRadius: token('radii.card'),
    backgroundColor: token('colors.quiet'),
  },
  badge: {
    position: 'absolute',
    insetBlockStart: token('spacing.md'),
    insetInlineEnd: token('spacing.md'),
    paddingInline: [token('spacing.sm')],
    borderRadius: token('radii.pill'),
    fontSize: token('fontSizes.sm'),
    color: token('colors.paper'),
    backgroundColor: token('colors.accent'),
  },
  title: {
    marginBlock: [token('spacing.zero'), token('spacing.sm')],
    fontSize: token('fontSizes.lg'),
    textAlign: 'start',
  },
  text: { margin: token('spacing.zero'), textAlign: 'justify' },
  isolate: { unicodeBidi: 'isolate', fontFamily: token('fontFamilies.code') },
  link: {
    display: 'inline-block',
    marginBlockStart: token('spacing.sm'),
    color: token('colors.link'),
    _focusVisible: {
      outlineWidth: token('borderWidths.focus'),
      outlineStyle: 'solid',
      outlineColor: token('colors.accent'),
      outlineOffset: '2px',
    },
    _after: {
      content: ['$resource', 'arrow-forward'],
      marginInlineStart: token('spacing.xs'),
    },
    // The direction is inherited, so the link has the one of its card.
    _rtl: { _after: { content: ['$resource', 'arrow-forward-rtl'] } },
  },
  vertical: {
    height: token('sizes.vertical-block'),
    padding: token('spacing.lg'),
    writingMode: 'vertical-rl',
    textOrientation: 'mixed',
    backgroundColor: token('colors.warningWash'),
  },
  verticalTitle: {
    marginBlock: [token('spacing.zero'), token('spacing.lg')],
    fontSize: token('fontSizes.lg'),
  },
  verticalText: {
    margin: token('spacing.zero'),
    lineBreak: 'strict',
    rubyPosition: 'over',
  },
  tcy: { textCombineUpright: 'all' },
});

export function RtlVertical() {
  return (
    <html dir="rtl" lang="ar">
      <Head title="RTL and vertical text reference" />
      <body {...props(styles.body)}>
        <section {...props(styles.card)} data-testid="card-rtl">
          <span {...props(styles.badge)} data-testid="badge-rtl">
            جديد
          </span>
          <h1 {...props(styles.title)} data-testid="title-rtl">
            الإعدادات العامة
          </h1>
          <p {...props(styles.text)} data-testid="text-rtl">
            {'اسم الملف: '}
            <bdi {...props(styles.isolate)} data-testid="bdi">
              report-2026.pdf
            </bdi>
            {' — تم التحميل.'}
          </p>
          <a {...props(styles.link)} data-testid="link-rtl" href="#next">
            التالي
          </a>
        </section>
        <section
          {...props(styles.card)}
          data-testid="card-ltr"
          dir="ltr"
          lang="en"
        >
          <span {...props(styles.badge)} data-testid="badge-ltr">
            New
          </span>
          <h1 {...props(styles.title)}>General settings</h1>
          <p {...props(styles.text)}>
            {'File name: '}
            <bdi {...props(styles.isolate)}>تقرير.pdf</bdi>
            {' uploaded.'}
          </p>
          <a {...props(styles.link)} data-testid="link-ltr" href="#next">
            Next
          </a>
        </section>
        <section
          {...props(styles.vertical)}
          data-testid="vertical"
          dir="ltr"
          lang="ja"
        >
          <h2 {...props(styles.verticalTitle)} data-testid="vertical-title">
            縦書きの見出し
          </h2>
          <p {...props(styles.verticalText)} data-testid="vertical-text">
            <ruby>
              漢字<rp>(</rp>
              <rt>かんじ</rt>
              <rp>)</rp>
            </ruby>
            を含む本文は右から左へ行が進みます。数字
            <span {...props(styles.tcy)} data-testid="tcy">
              12
            </span>
            は縦中横です。
          </p>
        </section>
      </body>
    </html>
  );
}
