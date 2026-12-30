/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * PandamStyle-owned types for the retained atomic and ordering contract.
 *
 * @flow strict
 */

import type { CompositeValue } from './atomic/preprocess-rules/CompositeValue';

export type RawValue = number | string | $ReadOnlyArray<number | string>;
export type StyleValue = null | RawValue;
// These names are retained at the internal type boundary for migrated rule
// tables. Their definitions and ownership are PandamStyle's.
export type TStyleValue = StyleValue;
export type TRawValue = RawValue;
export type NestedStyleValue = StyleValue | PrimitiveStyles | CompositeValue;
export type RawStyles = $ReadOnly<{ [string]: NestedStyleValue }>;
export type PrimitiveStyles = $ReadOnly<{ [string]: NestedStyleValue }>;

export type SelectorGroups = $ReadOnlyArray<$ReadOnlyArray<string>>;
/** A rule that declares variables of tokens, in parts. */
export type VariableRule = $ReadOnly<{
  selector: string,
  level: number,
  atRule: string,
  declarations: $ReadOnlyArray<string>,
}>;
export type InjectableStyle = {
  +additionalRules?: $ReadOnlyArray<InjectableStyle>,
  +selectorGroups?: SelectorGroups,
  +selectorConditions?: $ReadOnlyArray<string>,
  +within?: string,
  +priority: number,
  +ltr: string,
  +rtl: null | string,
  +generatedResets?: $ReadOnlyArray<string>,
  +variables?: VariableRule,
};

export type StyleRule = [string, string, InjectableStyle];
export type CompiledStyles = $ReadOnly<{
  [string]: null | string | $ReadOnly<{ [string]: null | string }>,
}>;
export type FlatCompiledStyles = $ReadOnly<{
  [string]: string | null,
  $$css: true | string,
}>;

export type EngineOptions = $ReadOnly<{
  classNamePrefix?: string,
  enableFontSizePxToRem?: ?boolean,
  enableLegacyValueFlipping?: ?boolean,
  enableLogicalStylesPolyfill?: ?boolean,
  enableMediaQueryOrder?: ?boolean,
  propertyValidationMode?: 'throw' | 'silent',
  styleResolution?:
    | 'application-order'
    | 'property-specificity'
    | 'legacy-expand-shorthands',
  subject?: string,
  useCSSLayers?: boolean,
  __pmsCount?: ?(name: string) => void,
  __pmsPerfPhase?: <T>(name: string, work: () => T) => T,
  ...
}>;
