/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The parts of a supervisor that both executables share. This module loads
// nothing: an executable can answer when the SDK or src/ cannot be imported.

/**
 * Take the writers of both output streams. Output that later code sends
 * through the stream objects is discarded.
 */
export function takeStreams(stdout, stderr) {
  const writers = {
    stdout: stdout.write.bind(stdout),
    stderr: stderr.write.bind(stderr),
  };
  for (const stream of [stdout, stderr]) {
    stream.write = (_chunk, encoding, callback) => {
      const done = typeof encoding === 'function' ? encoding : callback;
      if (typeof done === 'function') queueMicrotask(done);
      return true;
    };
    stream.on('error', () => {});
  }
  return writers;
}

/** Resolves to false when the line did not reach the stream. */
export function writeLine(send, line) {
  return new Promise((resolve) => {
    try {
      send(line + '\n', (error) => resolve(error == null));
    } catch {
      resolve(false);
    }
  });
}

/** The object on one envelope line, or null for any other value. */
export function parseEnvelope(line) {
  if (typeof line !== 'string' || /[\r\n]/.test(line)) return null;
  let value;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  return value == null || typeof value !== 'object' || Array.isArray(value)
    ? null
    : value;
}

/** A log record. It holds closed values only, never a message or a path. */
export const logRecord = (log, event, code = null) =>
  JSON.stringify({
    log,
    v: 1,
    event,
    errorClass: 'Error',
    code,
    frames: [],
    framesDropped: 0,
  });
