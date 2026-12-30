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
    color: token('colors.ink'),
  },
  icons: { display: 'flex', alignItems: 'center', gap: token('spacing.lg') },
  iconButton: {
    display: 'inline-grid',
    placeItems: 'center',
    width: token('sizes.icon-button'),
    height: token('sizes.icon-button'),
    padding: token('spacing.zero'),
    borderStyle: 'none',
    borderRadius: token('radii.control'),
    color: token('colors.accent'),
    backgroundColor: { base: 'transparent', hover: token('colors.wash') },
    cursor: 'pointer',
    $use: ['$resource', 'focusRing'],
  },
  icon: {
    width: token('sizes.icon-md'),
    height: token('sizes.icon-md'),
    fill: 'none',
    stroke: { base: 'currentColor', forcedColors: token('colors.systemText') },
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  },
  chart: {
    width: token('sizes.chart-width'),
    height: token('sizes.chart-height'),
    overflow: 'visible',
  },
  chartLine: {
    fill: 'none',
    stroke: {
      base: token('colors.accent'),
      forcedColors: token('colors.systemText'),
    },
    strokeWidth: 2,
    vectorEffect: 'non-scaling-stroke',
  },
  chartGuide: {
    stroke: token('colors.edge'),
    strokeDasharray: ['$resource', 'dashes'],
    vectorEffect: 'non-scaling-stroke',
  },
  chartLabel: {
    fontSize: token('fontSizes.chart'),
    fill: token('colors.muted'),
    dominantBaseline: 'middle',
  },
  media: {
    width: token('sizes.media'),
    margin: [token('spacing.xl'), token('spacing.zero')],
  },
  image: {
    display: 'block',
    width: token('sizes.full'),
    height: 'auto',
    aspectRatio: token('ratios.wide'),
    objectFit: 'cover',
    objectPosition: '50% 30%',
    borderRadius: token('radii.card'),
  },
  caption: {
    marginBlockStart: token('spacing.sm'),
    fontSize: token('fontSizes.dense'),
    color: token('colors.muted'),
  },
  qr: {
    width: token('sizes.qr'),
    height: token('sizes.qr'),
    padding: token('spacing.sm'),
    backgroundColor: token('colors.paper'),
  },
  qrImage: {
    width: token('sizes.full'),
    height: token('sizes.full'),
    objectFit: 'contain',
    imageRendering: 'pixelated',
  },
  masked: {
    width: token('sizes.mask'),
    height: token('sizes.mask'),
    backgroundColor: token('colors.accent'),
    mask: ['$resource', 'media-mask'],
    mixBlendMode: 'multiply',
    forcedColorAdjust: { forcedColors: 'none' },
  },
});

export function SvgMedia() {
  return (
    <html lang="en">
      <Head title="SVG and media reference" />
      <body {...props(styles.body)}>
        <div {...props(styles.icons)} data-testid="icons">
          <button
            {...props(styles.iconButton)}
            aria-label="Refresh"
            data-testid="icon-button"
            type="button"
          >
            <svg
              {...props(styles.icon)}
              aria-hidden="true"
              data-testid="icon"
              viewBox="0 0 24 24"
            >
              <path d="M4 12a8 8 0 0 1 14-5l2-2v6h-6l2-2a5 5 0 1 0 1 6" />
            </svg>
          </button>
          <svg
            {...props(styles.chart)}
            aria-label="Requests over time"
            data-testid="chart"
            role="img"
            viewBox="0 0 120 40"
          >
            <polyline
              {...props(styles.chartLine)}
              points="0,30 20,22 40,26 60,12 80,18 100,6 120,10"
            />
            <line
              {...props(styles.chartGuide)}
              x1="0"
              x2="120"
              y1="20"
              y2="20"
            />
            <text {...props(styles.chartLabel)} x="2" y="38">
              0
            </text>
          </svg>
        </div>
        <figure {...props(styles.media)} data-testid="media">
          <img
            {...props(styles.image)}
            alt="Abstract landscape"
            data-testid="media-img"
            height="480"
            src="media.svg"
            width="640"
          />
          <figcaption {...props(styles.caption)} data-testid="media-caption">
            Cover-fitted media in a 16:9 frame.
          </figcaption>
        </figure>
        <div {...props(styles.qr)} data-testid="qr">
          <img
            {...props(styles.qrImage)}
            alt="Pairing code"
            data-testid="qr-img"
            src="media.svg"
          />
        </div>
        <div {...props(styles.masked)} data-testid="masked" />
      </body>
    </html>
  );
}
