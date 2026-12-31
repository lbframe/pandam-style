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
    fontSize: token('fontSizes.dense'),
    lineHeight: token('lineHeights.dense'),
    color: token('colors.ink'),
  },
  scroll: {
    boxSizing: 'border-box',
    maxWidth: token('sizes.grid-viewport'),
    maxHeight: { base: token('sizes.grid-viewport-height'), print: 'none' },
    overflow: { base: 'auto', print: 'visible' },
    overscrollBehavior: 'contain',
    borderWidth: token('borderWidths.hairline'),
    borderStyle: 'solid',
    borderColor: token('colors.frame'),
  },
  insetRing: {
    _focusVisible: {
      outlineWidth: token('borderWidths.focus'),
      outlineStyle: 'solid',
      outlineColor: token('colors.accent'),
      outlineOffset: '-2px',
    },
  },
  grid: {
    borderCollapse: 'separate',
    borderSpacing: '0',
    tableLayout: 'fixed',
    width: 'max-content',
  },
  caption: {
    padding: token('spacing.sm'),
    textAlign: 'start',
    captionSide: 'top',
    fontWeight: token('fontWeights.strong'),
  },
  cell: {
    boxSizing: 'border-box',
    width: token('sizes.cell'),
    height: token('sizes.row'),
    paddingInline: [token('spacing.sm')],
    borderBottomWidth: token('borderWidths.hairline'),
    borderBottomStyle: 'solid',
    borderBottomColor: token('colors.rule'),
    whiteSpace: 'nowrap',
    verticalAlign: 'middle',
    textAlign: 'start',
    color: { selected: { forcedColors: token('colors.systemHighlightText') } },
    backgroundColor: {
      base: token('colors.paper'),
      rowHover: token('colors.quiet'),
      selected: {
        base: token('colors.selected'),
        // `rowHover` is stronger than `selected`, and the row stays selected.
        rowHover: token('colors.selected'),
        forcedColors: token('colors.systemHighlight'),
      },
    },
  },
  head: {
    position: { base: 'sticky', print: 'static' },
    top: token('spacing.zero'),
    zIndex: token('zIndices.sticky-header'),
    fontWeight: token('fontWeights.strong'),
    backgroundColor: token('colors.quiet'),
  },
  sticky: {
    position: { base: 'sticky', print: 'static' },
    left: token('spacing.zero'),
    zIndex: token('zIndices.sticky-column'),
    width: token('sizes.cell-key'),
    maxWidth: token('sizes.cell-key'),
    textOverflow: 'ellipsis',
    fontWeight: token('fontWeights.medium'),
  },
  corner: { zIndex: token('zIndices.sticky-corner') },
  number: { textAlign: 'end', fontVariantNumeric: 'tabular-nums' },
  truncate: { maxWidth: token('sizes.cell'), textOverflow: 'ellipsis' },
  status: {
    display: 'inline-block',
    paddingInline: [token('spacing.snug')],
    borderRadius: token('radii.pill'),
    fontSize: token('fontSizes.sm'),
  },
  ok: {
    color: token('colors.successInk'),
    backgroundColor: token('colors.successWash'),
  },
  warn: {
    color: token('colors.warningInk'),
    backgroundColor: token('colors.warningWash'),
  },
  error: {
    color: token('colors.dangerInk'),
    backgroundColor: token('colors.dangerWash'),
  },
});

const ROWS = [
  [
    'api-gateway-production-eu-west-primary',
    'eu-west',
    '1,204,551',
    '12',
    'platform',
    'Handles every public request and forwards it to the regional services behind the load balancer',
    'Healthy',
  ],
  ['billing', 'us-east', '88,019', '0', 'finance', 'Invoices', 'Degraded'],
  [
    'search',
    'ap-south',
    '431,700',
    '1,045',
    'discovery',
    'Full-text index',
    'Failing',
  ],
  ['mail', 'eu-west', '9,330', '2', 'platform', 'Outbound mail', 'Healthy'],
  ['media', 'us-west', '77,412', '7', 'content', 'Transcoding', 'Healthy'],
  [
    'reports',
    'eu-central',
    '1,018',
    '0',
    'finance',
    'Nightly exports',
    'Healthy',
  ],
  ['queue', 'eu-west', '52,640', '3', 'platform', 'Job dispatch', 'Healthy'],
  [
    'auth',
    'us-east',
    '990,112',
    '8',
    'identity',
    'Sign-in and tokens',
    'Healthy',
  ],
  [
    'search-index',
    'ap-south',
    '12,004',
    '0',
    'discovery',
    'Index rebuilds',
    'Degraded',
  ],
  ['exports', 'eu-central', '4,551', '1', 'finance', 'CSV exports', 'Healthy'],
  [
    'thumbnails',
    'us-west',
    '210,330',
    '19',
    'content',
    'Image resizing',
    'Healthy',
  ],
  ['audit-log', 'eu-west', '66,019', '0', 'security', 'Audit trail', 'Healthy'],
];

function Status({ name }) {
  return (
    <span
      {...props(
        styles.status,
        name === 'Healthy' && styles.ok,
        name === 'Degraded' && styles.warn,
        name === 'Failing' && styles.error,
      )}
    >
      {name}
    </span>
  );
}

function Row({ row, index }) {
  const [name, region, requests, errors, owner, description, status] = row;
  const id = (part) => (index === 1 ? `cell-1-${part}` : undefined);
  return (
    <tr
      {...props(markers.row, styles.insetRing)}
      aria-selected={index === 1 ? 'true' : undefined}
      data-testid={index <= 3 ? `row-${index}` : undefined}
      tabIndex={index === 1 ? undefined : -1}
    >
      <th
        {...props(styles.cell, styles.sticky)}
        data-testid={id('name')}
        scope="row"
      >
        {name}
      </th>
      <td {...props(styles.cell)}>{region}</td>
      <td {...props(styles.cell, styles.number)} data-testid={id('requests')}>
        {requests}
      </td>
      <td {...props(styles.cell, styles.number)}>{errors}</td>
      <td {...props(styles.cell)}>{owner}</td>
      <td
        {...props(styles.cell, styles.truncate)}
        data-testid={id('description')}
      >
        {description}
      </td>
      <td {...props(styles.cell)}>
        <Status name={status} />
      </td>
    </tr>
  );
}

export function DataGrid() {
  return (
    <html lang="en">
      <Head title="Dense data grid reference" />
      <body {...props(styles.body)}>
        <div
          {...props(styles.scroll, styles.insetRing)}
          aria-labelledby="grid-caption"
          data-testid="grid-scroll"
          role="region"
          tabIndex={0}
        >
          <table
            {...props(styles.grid)}
            aria-rowcount={13}
            data-testid="grid"
            role="grid"
          >
            <caption {...props(styles.caption)} id="grid-caption">
              Deployments
            </caption>
            <thead>
              <tr>
                <th
                  {...props(
                    styles.cell,
                    styles.head,
                    styles.sticky,
                    styles.corner,
                  )}
                  data-testid="head-name"
                  scope="col"
                >
                  Name
                </th>
                <th {...props(styles.cell, styles.head)} scope="col">
                  Region
                </th>
                <th
                  {...props(styles.cell, styles.head, styles.number)}
                  scope="col"
                >
                  Requests
                </th>
                <th
                  {...props(styles.cell, styles.head, styles.number)}
                  scope="col"
                >
                  Errors
                </th>
                <th {...props(styles.cell, styles.head)} scope="col">
                  Owner
                </th>
                <th {...props(styles.cell, styles.head)} scope="col">
                  Description
                </th>
                <th {...props(styles.cell, styles.head)} scope="col">
                  Status
                </th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map((row, i) => (
                <Row index={i + 1} key={row[0]} row={row} />
              ))}
            </tbody>
          </table>
        </div>
      </body>
    </html>
  );
}
