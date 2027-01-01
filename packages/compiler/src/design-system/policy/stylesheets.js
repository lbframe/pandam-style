/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * #580: the stylesheet of an installed package, which the definition can approve by
 * its exact name. A page then imports it for its effect alone.
 */

const NAME = '[a-z0-9~-][a-z0-9._~-]*';
const PACKAGE_STYLESHEET = new RegExp(
  `^(?:@${NAME}/)?${NAME}(?:/[\\w@+~-][\\w@.+~-]*)*/[\\w@+~-][\\w@.+~-]*\\.css$`,
);

/** Whether a page can only mean a file of a package: no path, query or pattern. */
export const isPackageStylesheet = (request) =>
  typeof request === 'string' &&
  request.length <= 512 &&
  PACKAGE_STYLESHEET.test(request);

/** Why a list of approved stylesheets is none, and where. */
export function approvedStylesheetsFault(list) {
  if (!Array.isArray(list)) return { reason: 'stylesheet-list' };
  const entries = Array.from(list);
  const index = entries.findIndex(
    (entry, at) => !isPackageStylesheet(entry) || entries.indexOf(entry) !== at,
  );
  if (index === -1) return null;
  return {
    reason: isPackageStylesheet(entries[index])
      ? 'stylesheet-duplicate'
      : 'stylesheet-name',
    index,
  };
}
