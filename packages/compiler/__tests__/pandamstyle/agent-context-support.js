/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const { compiler, follow, readReferenced, sha256 } = require('./agent-helpers');

const bytesOf = (value) => Buffer.byteLength(compiler.canonicalJson(value));
const listBytes = (records) =>
  records.length === 0 ? 0 : bytesOf(records) - 2;

/** The item a record of a whole list or of a delta holds. */
const itemOf = (record) =>
  record.kind === 'pandamstyle-context-change' ? record.item : record;
const isRemoval = (record) => record.change === 'removed';

function assertPage(response) {
  expect(response.outcome).toBe('success');
  const { result, page, limits } = response;
  const { records, withheld, offset } = result.page;
  const { essential, sections, budget, next } = result.summary;
  expect(response.withheld).toEqual(withheld);
  expect(limits.responseBytes).toBe(
    Buffer.byteLength(JSON.stringify(response)),
  );
  expect(limits.responseBytes).toBeLessThanOrEqual(limits.maxResponseBytes);
  expect(page).toMatchObject({
    offset,
    returned: records.length,
    total: result.page.total,
  });
  expect(budget.items.used).toBe(records.length);
  expect(budget.items.used).toBeLessThanOrEqual(budget.items.limit);
  expect(budget.bytes.used).toBe(listBytes(records));
  expect(budget.bytes.used).toBeLessThanOrEqual(budget.bytes.limit);
  expect(essential.state).toBe(
    essential.total === essential.returned ? 'complete' : 'split',
  );
  expect(next).toBe(
    withheld.length ? 'read-withheld' : page.truncated ? 'continue' : 'none',
  );
  expect(sections.contract.state).toBe('listed');
  expect(result.page.list).toBe(
    result.summary.delta.state === 'delta' ? 'context-changes' : 'context',
  );
  // Only the page that ends a list can name it.
  if (page.truncated) expect(result.summary.cursor).toBeNull();
  else expect(result.summary.cursor).toMatch(/^[a-f0-9]{64}$/);
  return result;
}

async function walk(project, first) {
  let response = first;
  const records = [];
  const pages = [];
  while (response !== null) {
    const result = assertPage(response);
    const { offset, total, records: returned, withheld } = result.page;
    expect(offset).toBe(records.length);
    records.push(...returned);
    if (withheld.length !== 0) {
      expect(returned).toEqual([]);
      const read = response.references.find(
        (ref) => ref.operation === 'records.read',
      );
      expect(read.input.rev).toEqual(response.identities.revision);
      expect(read.input.address).toEqual(withheld[0].address);
      const reconstructed = await readReferenced(project.dispatch, read);
      expect(reconstructed.text.length).toBe(withheld[0].bytes);
      expect(sha256(reconstructed.text)).toBe(withheld[0].sha256);
      records.push(JSON.parse(reconstructed.text));
    }
    pages.push(result);
    const next = response.references.find((ref) => ref.operation === 'context');
    expect(response.references).toHaveLength(
      Number(next !== undefined) + withheld.length,
    );
    expect(response.page.nextOffset).toBe(
      records.length < total ? records.length : null,
    );
    if (next === undefined) {
      expect(records).toHaveLength(total);
      break;
    }
    expect(next.input.page.offset).toBeGreaterThan(offset);
    expect(next.input.page.offset).toBe(records.length);
    response = await follow(project.dispatch, next);
  }
  for (const { page, summary } of pages) {
    const { offset, withheld, records: returned } = page;
    const end = offset + returned.length;
    const check = (counts, select) => {
      const n = (start, end) => records.slice(start, end).filter(select).length;
      expect(counts).toMatchObject({
        total: n(0),
        before: n(0, offset),
        returned: n(offset, end),
        withheld: n(end, end + withheld.length),
        after: n(end + withheld.length),
      });
    };
    const isEssential = (record) =>
      itemOf(record)?.selection.class === 'essential';
    const essential = records.filter(isEssential);
    check(summary.essential, isEssential);
    expect(summary.essential.bytes).toBe(listBytes(essential));
    expect(summary.essential.largest).toBe(
      Math.max(0, ...essential.map(bytesOf)),
    );
    let sectionTotal = 0;
    let sectionBytes = 0;
    for (const [section, counts] of Object.entries(summary.sections)) {
      const select = (record) => itemOf(record)?.section === section;
      const inSection = records.filter(select);
      if (counts.state === 'listed') {
        check(counts, select);
        expect(counts.bytes).toBe(
          inSection.reduce((sum, item) => sum + bytesOf(item), 0),
        );
        sectionTotal += counts.total;
        sectionBytes += counts.bytes;
      } else {
        const included =
          (section === 'import' && summary.level !== 'summary') ||
          (section === 'convention' && summary.level === 'examples');
        const { files, regions } = summary.inputs;
        expect(counts).toEqual(
          section === 'violation'
            ? { state: 'unavailable', reason: 'not-validated' }
            : !included
              ? { state: 'not-requested' }
              : {
                  state: 'unavailable',
                  reason:
                    files.given + regions.given === 0
                      ? 'no-file-input'
                      : 'usage-unavailable',
                },
        );
        expect(inSection).toEqual([]);
      }
    }
    // A delta counts its removals apart: they hold no item.
    const removals = records.filter(isRemoval);
    expect(summary.delta.removed ?? 0).toBe(removals.length);
    sectionTotal += removals.length;
    sectionBytes += removals.reduce((sum, item) => sum + bytesOf(item), 0);
    expect(sectionTotal).toBe(records.length);
    expect(sectionBytes + Math.max(0, records.length - 1)).toBe(
      listBytes(records),
    );
  }
  return { records, pages };
}

module.exports = { assertPage, bytesOf, itemOf, listBytes, walk };
