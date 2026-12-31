/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

const fs = require('node:fs');

// #583: names a component file that the compiler cannot read, for webpack and for
// Turbopack. Another file of the same format passes as it is.
module.exports = function pandamStyleFormatLoader(source, inputMap) {
  const callback = this.async();
  import('@pandamstyle/compiler/host')
    .then(({ sourceFormatRefusal }) =>
      sourceFormatRefusal({
        ...this.getOptions(),
        file: fs.realpathSync.native(this.resourcePath),
        source: String(source),
      }),
    )
    .then(
      (refusal) => callback(refusal, source, inputMap),
      (error) => callback(error),
    );
};
