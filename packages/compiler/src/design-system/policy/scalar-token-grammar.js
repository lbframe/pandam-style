/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { unitsOfType } from '../../targets/units';
import { numericConstraint } from './grammar';
import { FILTER_FUNCTIONS } from './effect-domains';
import { componentReason, MAGNITUDE } from './literals';
import { CSS_WIDE_KEYWORDS } from './domains';
import parseCssValue from 'postcss-value-parser';

// The approved functions that give a length.
export const MATH_FUNCTIONS = new Set(['calc', 'min', 'max', 'clamp']);

let number;
let lengthPercentage;
let transforms;
let filters;

/** A resource color occupies one component after author-text safety. */
export function isSingleColor(text) {
  const parts = parseCssValue(text ?? '').nodes.filter(
    ({ type }) => type !== 'space',
  );
  if (parts.length !== 1) return false;
  const { type, value } = parts[0];
  if (type === 'function') return true;
  const word = value.toLowerCase();
  return (
    type === 'word' &&
    !CSS_WIDE_KEYWORDS.includes(word) &&
    word !== 'revert-layer' &&
    /^(?:#[\da-f]{3,4}|#[\da-f]{6}|#[\da-f]{8}|[a-z][a-z-]*)$/.test(word)
  );
}
function numbers() {
  number ??= [numericConstraint('<number>')];
  return number;
}
function lengths() {
  lengthPercentage ??= [numericConstraint('<length-percentage>')];
  return lengthPercentage;
}

// Reuse the S1 tokens. Spaces around binary plus/minus are significant to
// CSS math even after the insignificant whitespace tokens are removed.
function significant(tokens) {
  return tokens.flatMap(([type, , , , data], index) => {
    if (type === 'whitespace-token' || type === 'EOF-token') return [];
    return [
      { type, data, spaced: tokens[index - 1]?.[0] === 'whitespace-token' },
    ];
  });
}

function reading(token) {
  if (token?.type === 'number-token')
    return { value: token.data.value, unit: null };
  if (token?.type === 'percentage-token')
    return { value: token.data.value, unit: '%' };
  if (token?.type === 'dimension-token')
    return { value: token.data.value, unit: token.data.unit.toLowerCase() };
  return null;
}

function ratioReason(tokens) {
  const [first, slash, second] = tokens;
  if (
    tokens.length !== 1 &&
    (tokens.length !== 3 || slash?.data?.value !== '/')
  )
    return 'grammar';
  for (const token of tokens.length === 1 ? [first] : [first, second]) {
    const value = reading(token);
    if (value == null) return 'grammar';
    const cause = componentReason(numbers(), value);
    if (cause != null) return cause;
    if (value.value <= 0) return 'out-of-bounds';
  }
  return null;
}

const angleReason = (value) =>
  unitsOfType('angle').includes(value.unit) ||
  (value.unit == null && value.value === 0)
    ? componentReason(numbers(), { value: value.value, unit: null })
    : 'unit-not-applicable';

const numeric = (constraint) => (value) => componentReason(constraint, value);
function functionGrammar(category) {
  if (category === 'filters') {
    // The functions that `value-safety.js` lets a token call; a `filter`
    // resource takes the others (CE-05.2).
    filters ??= new Map(
      ['blur', 'grayscale'].map((name) => [
        name,
        [1, 1, numeric(FILTER_FUNCTIONS[name].map(numericConstraint))],
      ]),
    );
    return filters;
  }
  transforms ??= new Map([
    ['translate', [1, 2, numeric(lengths())]],
    ['translatex', [1, 1, numeric(lengths())]],
    ['translatey', [1, 1, numeric(lengths())]],
    ['scale', [1, 2, numeric(numbers())]],
    ['rotate', [1, 1, angleReason]],
  ]);
  return transforms;
}

function functionListReason(tokens, functions) {
  if (
    tokens.length === 1 &&
    tokens[0].type === 'ident-token' &&
    tokens[0].data.value.toLowerCase() === 'none'
  )
    return null;
  if (tokens.length === 0) return 'grammar';
  let index = 0;
  while (index < tokens.length) {
    const fn = tokens[index++];
    const signature =
      fn.type === 'function-token' &&
      functions.get(fn.data.value.toLowerCase());
    if (!signature) return 'grammar';
    const [min, max, check] = signature;
    let count = 0;
    do {
      const value = reading(tokens[index++]);
      if (value == null) return 'grammar';
      const cause = check(value);
      if (cause != null) return cause;
      count++;
    } while (tokens[index++]?.type === 'comma-token');
    if (tokens[index - 1]?.type !== ')-token' || count < min || count > max)
      return 'grammar';
  }
  return null;
}

function mathValue(
  unit,
  value,
  sign = value == null ? null : Math.sign(value),
) {
  if (
    value != null &&
    (!Number.isFinite(value) || Math.abs(value) > MAGNITUDE)
  ) {
    throw new MathRefusal('out-of-bounds');
  }
  return { unit, value, sign };
}

class MathRefusal {
  constructor(cause) {
    this.cause = cause;
  }
}

function compatible(left, right) {
  if (left.unit === right.unit) return left.unit;
  if (left.unit == null || right.unit == null)
    throw new MathRefusal('unit-not-applicable');
  return 'mixed';
}

function add(left, right, direction) {
  const unit = compatible(left, right);
  if (unit !== 'mixed')
    return mathValue(unit, left.value + direction * right.value);
  const sign = right.sign == null ? null : direction * right.sign;
  return mathValue(
    unit,
    null,
    left.sign === sign || sign === 0
      ? left.sign
      : left.sign === 0
        ? sign
        : null,
  );
}

function multiply(left, right, divide) {
  if (divide && (right.unit != null || right.value === 0))
    throw new MathRefusal('grammar');
  if (left.unit != null && right.unit != null)
    throw new MathRefusal('unit-not-applicable');
  const unit = left.unit ?? right.unit;
  if (left.value != null && right.value != null) {
    return mathValue(
      unit,
      divide ? left.value / right.value : left.value * right.value,
    );
  }
  const sign =
    left.sign == null || right.sign == null ? null : left.sign * right.sign;
  return mathValue(unit, null, sign);
}

function compare(left, right, choose) {
  const unit = compatible(left, right);
  if (unit !== 'mixed') return mathValue(unit, choose(left.value, right.value));
  const sign =
    left.sign == null || right.sign == null
      ? null
      : choose(left.sign, right.sign);
  return mathValue(unit, null, sign);
}

function sizeExpressionReason(tokens) {
  const first = tokens[0];
  if (first?.type !== 'function-token') return 'grammar';
  let index = 0;

  function expression(depth, minimum = 0) {
    if (depth > 24) throw new MathRefusal('grammar');
    const token = tokens[index++];
    const value = reading(token);
    let left;
    if (value != null) {
      const cause = componentReason(
        value.unit == null ? numbers() : lengths(),
        value,
      );
      if (cause != null) throw new MathRefusal(cause);
      left = mathValue(value.unit, value.value);
    } else if (token?.type === '(-token' || token?.type === 'function-token') {
      const name = token.data?.value?.toLowerCase() ?? 'calc';
      if (
        name !== 'calc' &&
        name !== 'min' &&
        name !== 'max' &&
        name !== 'clamp'
      ) {
        throw new MathRefusal('grammar');
      }
      const args = [expression(depth + 1)];
      while (tokens[index]?.type === 'comma-token') {
        index++;
        args.push(expression(depth + 1));
      }
      if (tokens[index++]?.type !== ')-token') throw new MathRefusal('grammar');
      if (name === 'calc' && args.length === 1) left = args[0];
      else if (name === 'min' || name === 'max') {
        const choose = name === 'min' ? Math.min : Math.max;
        left = args.reduce((a, b) => compare(a, b, choose));
      } else if (name === 'clamp' && args.length === 3) {
        left = compare(args[0], compare(args[1], args[2], Math.min), Math.max);
      } else throw new MathRefusal('grammar');
    } else throw new MathRefusal('grammar');

    for (
      let operator = tokens[index];
      operator?.type === 'delim-token';
      operator = tokens[index]
    ) {
      const symbol = operator.data.value;
      const sum = symbol === '+' || symbol === '-';
      if (!sum && symbol !== '*' && symbol !== '/') break;
      const precedence = sum ? 1 : 2;
      if (precedence < minimum) break;
      index++;
      if (sum && (!operator.spaced || !tokens[index]?.spaced))
        throw new MathRefusal('grammar');
      const right = expression(depth + 1, precedence + 1);
      left = sum
        ? add(left, right, symbol === '+' ? 1 : -1)
        : multiply(left, right, symbol === '/');
    }
    return left;
  }

  try {
    const result = expression(0);
    if (index !== tokens.length) return 'grammar';
    if (result.unit == null) return 'number-not-length';
    return result.sign === -1 ? 'out-of-bounds' : null;
  } catch (error) {
    if (error instanceof MathRefusal) return error.cause;
    throw error;
  }
}

/** The parts of a shadow list that only `box-shadow` has (#529). */
function shadowParts(tokens) {
  const parts = new Set();
  let depth = 0;
  let lengths = 0;
  for (const { type, data } of tokens) {
    if (depth === 0) {
      if (type === 'comma-token') lengths = 0;
      else if (
        type === 'ident-token' &&
        String(data.value).toLowerCase() === 'inset'
      )
        parts.add('inset');
      else if (
        reading({ type, data }) != null ||
        (type === 'function-token' &&
          MATH_FUNCTIONS.has(String(data.value).toLowerCase()))
      )
        if (++lengths > 3)
          // x, y, blur, then the spread.
          parts.add('spread');
    }
    if (type === 'function-token' || type === '(-token') depth++;
    else if (type === ')-token') depth--;
  }
  return Object.freeze([...parts]);
}

/** Extra facts for a typed value whose shape is handled by its category. */
export function scalarShapeFacts(category, tokens, numericFacts) {
  if (category === 'shadows')
    return {
      shape: true,
      cause: null,
      parts: shadowParts(significant(tokens)),
    };
  if (category === 'ratios')
    return { shape: true, cause: ratioReason(significant(tokens)) };
  if (category === 'transforms' || category === 'filters') {
    return {
      shape: true,
      cause: functionListReason(significant(tokens), functionGrammar(category)),
    };
  }
  if (
    category === 'zIndices' &&
    tokens.some(
      ([type, , , , data]) =>
        type === 'number-token' && data.type !== 'integer',
    )
  )
    return { shape: true, cause: 'non-integer' };
  if (numericFacts != null) return numericFacts;
  if (category !== 'sizes') return { shape: true, cause: 'grammar' };
  const parts = significant(tokens);
  if (parts.length === 1 && parts[0].type === 'ident-token') {
    return {
      shape: true,
      keyword: parts[0].data.value.toLowerCase(),
      cause: null,
    };
  }
  const cause = sizeExpressionReason(parts);
  return { shape: true, cause };
}
