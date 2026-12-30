/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PandamStyle - the project's stylesheet, as INCREMENTAL state (Spike 3, Phase B).
 *
 * WHAT THIS IS
 *
 * A project-level owner of the cascade. The StyleX aggregator is unchanged and
 * remains the semantic reference: this module reuses its comparator, its
 * specificity bump, its theme-selector rewrite, its RTL wrapping and its layer
 * grouping, and adds exactly one thing it never had - a record of WHICH FILES
 * OWN EACH RULE, so that a rule whose last owner leaves can disappear and a rule
 * whose owner merely changed can stay.
 *
 * THE PROBLEM IT SOLVES
 *
 * A full aggregation is O(total rule contributions): it re-derives the whole
 * cascade order and re-serialises the whole stylesheet on every revision, for a
 * revision that changed one file. Measured at c10000 that was 210ms of a
 * 950ms revision.
 *
 * THE MODEL
 *
 *   RuleRecord  one atomic rule: its collection key, its priority, its rendered
 *               text, and the SET of files that contribute it.
 *
 *   A file owns a rule while the file's contribution names it. The rule exists
 *   while at least one file owns it. Deleting one of two owners therefore does
 *   NOT remove the rule, and the rule disappears only when its owner set empties
 *   - which is the property a refcount has to have and the one a "re-derive from
 *   the surviving files" approach gets for free only by doing the whole job again.
 *
 * RULE IDENTITY
 *
 * The aggregator deduplicates by collection key. The first priority group
 * uses the atomic class name and any further groups use that name plus their
 * priority. Each owner contributes all groups. When a second owner arrives,
 * differing text or priority triggers a full rebuild.
 *
 * ORDERING
 *
 * Cascade order is semantic, so "append the new rule at the end" is exactly the
 * wrong answer and is not implemented anywhere in this file. The order is
 * maintained with the aggregator's own comparator: a new rule is binary-searched
 * into the sorted array at the position that comparator gives it, and a removed
 * rule is spliced out. Because the ordering is total - the final tiebreak is the
 * whole rule text, which contains a unique class name - an array built this way
 * is the array a full `.sort()` of the same contributions would produce.
 *
 * WHAT IS STILL O(total), AND WHY THAT IS THE POINT
 *
 * Two things, and both are measured separately from the rule update:
 *
 *   - grouping walks the sorted array. O(n) pointer comparisons, no string work.
 *   - joining the group texts into one stylesheet. O(bytes), unavoidable while
 *     the published artifact is a single file.
 *
 * Everything expensive - ordering a new rule, transforming a rule into its final
 * text, re-serialising a layer group - is done once per CHANGED rule, and a
 * group is re-serialised only when one of its members changed.
 */

import {
  createRuleComparator,
  layerHeader,
  liveVariables,
  logicalFloatVars as computeLogicalFloatVars,
  splitConstantRules,
  transformRuleEntry,
  variablesReadBy,
} from '../../engine/index';
import { count, perfNow } from '../../observability/metrics';

/** The owner key reserved for the design system's own injected rules. */
const DESIGN_SYSTEM_OWNER = '\u0000pandamstyle:design-system';

/**
 * Whether two rules have one text. The texts themselves are compared: a short
 * digest of them once took a new value for the old one (CE-12.2).
 */
const sameText = (a, b) => a.ltr === b.ltr && a.rtl === b.rtl;

/** Whether two compilations of one file contributed the same rules. */
function sameRules(a, b) {
  return (
    a.length === b.length &&
    a.every(([className, styleObj, priority], i) => {
      const [otherName, other, otherPriority] = b[i];
      const keys = Object.keys(styleObj);
      return (
        className === otherName &&
        priority === otherPriority &&
        keys.length === Object.keys(other).length &&
        keys.every((key) => styleObj[key] === other[key])
      );
    })
  );
}

const sameNames = (a, b) =>
  b !== null && a.size === b.size && [...a].every((name) => b.has(name));

/**
 * @param config the aggregator's own config object, passed straight through so
 *        the two cannot disagree about layers.
 */
export function createCssState(config) {
  const compare = createRuleComparator();
  const base = typeof config === 'boolean' ? { useLayers: config } : config;
  let transformConfig = base;
  const transform = (record, index) =>
    transformRuleEntry(record, index, transformConfig);

  /** Rule key (className plus an optional branch priority) -> record. */
  let records = new Map();
  /** file -> Set<className> */
  let ownerIndex = new Map();
  /**
   * file -> the rule list this state last applied for it.
   *
   * The state records what it has applied, so what is left to apply is a
   * comparison with the revision being published and not a claim made by that
   * revision. A revision can be validated or prepared and never published; its
   * recompilations reach this state with the next publication, whichever
   * revision that is. A compilation always produces a new list, so identity
   * answers "same contribution?" with one lookup per file and no rule work, and
   * the rules themselves are compared only for a file that was compiled again.
   */
  let applied = new Map();
  /**
   * Takes back the last `apply`, or null once `commit` has accepted it.
   *
   * This state describes the PUBLISHED stylesheet. A publication can still be
   * refused after its stylesheet was derived, and an attempt that never reached
   * the output directory must not become what the next one is compared with.
   */
  let undo = null;
  /** The sorted array. */
  let ordered = [];
  /** The current constant-substitution table, and a digest of its identity. */
  let constSig = null;
  /** Current design-system-owned CSS rule identity, keyed by class name. */
  let designSystemRuleKeys = new Map();
  /** Groups of `ordered` split by Math.floor(priority / 1000). */
  let groups = [];
  /** How many records carry a logical float, for the preamble. */
  let logicalFloatCount = 0;
  /** Name of a variable -> how many records read it. */
  let readers = new Map();
  /** Changes when a name gets its first reader or loses its last one. */
  let readersVersion = 0;
  /** The names that the code of a page holds. */
  let namesInCode = new Set();
  /** The variables that the stylesheet declares, and what they were read from. */
  let live = null;
  let liveFrom = null;
  let lastCss = null;

  // Per-revision. A benchmark row has to describe the revision it was taken in,
  // so these are reset at the start of every `apply` and are not cumulative.
  let revision = {
    rulesAdded: 0,
    rulesRemoved: 0,
    refcountChanged: 0,
    orderInserted: 0,
    orderRemoved: 0,
  };
  const totals = { fallbacks: 0, lastFallbackReason: null };

  // ------------------------------------------------------------ identity ----

  // The record is the style object too: the comparator keeps what it read of a
  // rule by this identity, so an edit reads only the rules that are new.
  const tupleOf = (record) => [record.className, record, record.priority];

  /**
   * Where `record` belongs in the sorted array, by the aggregator's comparator.
   *
   * A binary search over the existing order. The comparator is total, so this
   * finds the same position a full sort would have placed the rule at.
   */
  const insertionPoint = (record) => {
    let lo = 0;
    let hi = ordered.length;
    const tuple = tupleOf(record);
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (compare(tupleOf(ordered[mid]), tuple) <= 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  const insertOrdered = (record) => {
    const at = insertionPoint(record);
    ordered.splice(at, 0, record);
    return at;
  };

  // ------------------------------------------------------ constant rules ----

  const buildConsts = (constantRules) => {
    const constsMap = new Map();
    for (const [keyhash, ruleObj] of constantRules) {
      const constVal = ruleObj.constVal;
      const constName = `var(--${keyhash})`;
      constsMap.set(constName, constVal);
    }
    const parts = [];
    const resolveConstant = (value, visited = new Set()) => {
      if (typeof value !== 'string') return value;
      const regex = /var\((--[A-Za-z0-9_-]+)\)/g;
      let result = value;
      let match;
      while ((match = regex.exec(result)) !== null) {
        if (match == null) continue;
        const ref = match[1];
        if (visited.has(ref)) {
          throw new Error(`circular reference detected for constant ${ref}`);
        }
        const refKey = `var(${ref})`;
        const refValue = constsMap.get(refKey);
        if (refValue == null) continue;
        visited.add(ref);
        const replacement = resolveConstant(refValue, visited);
        result = result.replace(match[0], () => replacement.toString());
        visited.delete(ref);
        regex.lastIndex = 0;
      }
      return result;
    };
    for (const [key, value] of constsMap.entries()) {
      const resolved = resolveConstant(value);
      constsMap.set(key, resolved);
      parts.push(`${key}=${String(resolved)}`);
    }
    return { constsMap, sig: parts.sort().join('|') };
  };

  /**
   * The aggregator's constant substitution, applied to one rule's text.
   *
   * This runs BEFORE ordering, because the comparator reads the substituted
   * text. That is also why a change to the constant set invalidates the whole
   * order rather than a few rules: the keys the comparator compares can all
   * move at once.
   */
  const substitute = (styleObj, constsMap) => {
    const out = {};
    for (const dir of Object.keys(styleObj)) {
      let original = styleObj[dir];
      for (const [varRef, constValue] of constsMap.entries()) {
        if (typeof original !== 'string') continue;
        const replacement = String(constValue);
        original = original.replaceAll(varRef, () => replacement);
        if (replacement.startsWith('var(') && replacement.endsWith(')')) {
          const inside = replacement.slice(4, -1).trim();
          const commaIdx = inside.indexOf(',');
          const targetName = commaIdx >= 0 ? inside.slice(0, commaIdx) : inside;
          const constName = varRef.slice(4, -1);
          original = original.replaceAll(`${constName}:`, `${targetName}:`);
        }
        out[dir] = original;
      }
      if (out[dir] === undefined) out[dir] = original;
    }
    return out;
  };

  // ------------------------------------------------------------- mutation ----

  const makeRecord = (className, styleObj, priority, constsMap) => {
    const substituted = substitute(styleObj, constsMap);
    const ltr = substituted.ltr;
    const rtl = substituted.rtl ?? null;
    // The logical-float preamble, decided by the aggregator's own function for
    // this one rule. O(1) per new rule, and no second copy of the predicate.
    const hasLogicalFloat =
      computeLogicalFloatVars([[className, styleObj, priority]]) !== '';
    return {
      className,
      priority: priority ?? 0,
      ltr,
      rtl,
      selectorGroups: styleObj.selectorGroups,
      within: styleObj.within,
      variables: styleObj.variables,
      reads: variablesReadBy({ ...styleObj, ltr, rtl }),
      owners: new Set(),
      hasLogicalFloat,
      isConstant: styleObj?.constKey != null && styleObj?.constVal != null,
    };
  };

  /** Counts what a record reads when it enters (1) or leaves (-1). */
  const countReads = (record, by) => {
    for (const name of record.reads) {
      const before = readers.get(name) ?? 0;
      if (before + by === 0) readers.delete(name);
      else readers.set(name, before + by);
      if (before === 0 || before + by === 0) readersVersion += 1;
    }
  };

  /** The reason the current state cannot be maintained incrementally. */
  let identityViolation = null;

  const addOwner = (owner, className, styleObj, priority, duringRebuild) => {
    let record = records.get(className);
    if (record === undefined) {
      record = makeRecord(className, styleObj, priority, currentConsts);
      records.set(className, record);
      if (duringRebuild) {
        // The rebuild sorts ONCE at the end; inserting here would be quadratic.
        ordered.push(record);
      } else {
        // The caller places it, once, after this file's whole contribution is
        // in. Placing it here AND there is how a rule ends up in the stylesheet
        // twice - once in its cascade position and once at the end.
        record.needsOrdering = true;
        revision.orderInserted += 1;
      }
      // Counted either way. A rebuild creates every rule in the project, and
      // reporting that as zero additions would make the most expensive path the
      // only one that claims to have done nothing.
      revision.rulesAdded += 1;
      if (record.hasLogicalFloat) logicalFloatCount += 1;
      countReads(record, 1);
    } else {
      // THE IDENTITY CLAIM, CHECKED RATHER THAN ASSUMED.
      //
      // Two owners naming the same class name must be describing the same
      // atomic rule. StyleX's class name is a content hash of the declaration, so
      // they do - and this compares the rendered text anyway, because "they do"
      // is a property of the backend that this layer should not take on trust.
      // A disagreement is a fallback, never a silent preference for one of them.
      if (
        !sameText(textOfRule(styleObj), record) ||
        (priority ?? 0) !== record.priority
      ) {
        identityViolation = { className };
        return;
      }
      if (!duringRebuild) revision.refcountChanged += 1;
    }
    if (record.owners.has(owner)) return;
    record.owners.add(owner);
    let owned = ownerIndex.get(owner);
    if (owned === undefined) {
      owned = new Set();
      ownerIndex.set(owner, owned);
    }
    owned.add(className);
  };

  /**
   * Retires one owner's contribution.
   *
   * A rule whose owner set is still non-empty SURVIVES - that is the whole
   * point of tracking ownership - and only a rule whose last owner has left is
   * removed. The removal is a single filter pass rather than one search per
   * rule, so the cost is one pass over the rule set per file that changed.
   */
  const dropOwner = (owner) => {
    const owned = ownerIndex.get(owner);
    if (owned === undefined) return 0;
    ownerIndex.delete(owner);
    const dead = new Set();
    for (const className of owned) {
      const record = records.get(className);
      if (record === undefined) continue;
      record.owners.delete(owner);
      if (record.owners.size > 0) {
        revision.refcountChanged += 1;
        continue;
      }
      dead.add(record);
      if (record.hasLogicalFloat) logicalFloatCount -= 1;
      countReads(record, -1);
      records.delete(className);
    }
    if (dead.size === 0) return 0;
    ordered = ordered.filter((r) => !dead.has(r));
    revision.rulesRemoved += dead.size;
    revision.orderRemoved += dead.size;
    return dead.size;
  };

  const removeOwnerClasses = (owner, classNames) => {
    const owned = ownerIndex.get(owner);
    if (owned === undefined || classNames.length === 0) return 0;
    const dead = new Set();
    for (const className of classNames) {
      if (!owned.delete(className)) continue;
      const record = records.get(className);
      if (record === undefined) continue;
      record.owners.delete(owner);
      if (record.owners.size > 0) {
        revision.refcountChanged += 1;
        continue;
      }
      dead.add(record);
      if (record.hasLogicalFloat) logicalFloatCount -= 1;
      countReads(record, -1);
      records.delete(className);
    }
    if (owned.size === 0) ownerIndex.delete(owner);
    if (dead.size === 0) return 0;
    ordered = ordered.filter((record) => !dead.has(record));
    revision.rulesRemoved += dead.size;
    revision.orderRemoved += dead.size;
    return dead.size;
  };

  let currentConsts = new Map();

  const textOfRule = (styleObj) => {
    const { ltr, rtl = null } = substitute(styleObj, currentConsts);
    return { ltr, rtl };
  };

  const updateDesignSystemOwner = (rules) => {
    const nextRules = new Map();
    for (const [className, styleObj, priority] of rules ?? []) {
      if (styleObj?.constKey != null && styleObj?.constVal != null) continue;
      nextRules.set(className, {
        styleObj,
        priority,
        text: textOfRule(styleObj),
      });
    }
    const isKept = (className) => {
      const [previous, next] = [designSystemRuleKeys, nextRules].map((rules) =>
        rules.get(className),
      );
      return (
        previous != null &&
        next != null &&
        (previous.priority ?? 0) === (next.priority ?? 0) &&
        sameText(previous.text, next.text)
      );
    };
    const changed = [...designSystemRuleKeys.keys()].filter(
      (className) => !isKept(className),
    );
    removeOwnerClasses(DESIGN_SYSTEM_OWNER, changed);
    for (const [className, next] of nextRules) {
      if (isKept(className)) continue;
      addOwner(
        DESIGN_SYSTEM_OWNER,
        className,
        next.styleObj,
        next.priority,
        false,
      );
      const record = records.get(className);
      if (record?.needsOrdering === true) {
        record.needsOrdering = false;
        insertOrdered(record);
      }
    }
    designSystemRuleKeys = nextRules;
  };

  /** Replaces one file's whole contribution. */
  const setFile = (file, rules) => {
    dropOwner(file);
    let added = 0;
    for (const [className, styleObj, priority] of rules) {
      if (styleObj?.constKey != null && styleObj?.constVal != null) continue;
      addOwner(file, className, styleObj, priority, false);
      added += 1;
    }
    // Place this file's new rules in the cascade, each at the position the
    // aggregator's comparator gives it. Inserting them one at a time is safe
    // precisely BECAUSE the comparator is a total order: the array is sorted
    // again after every insertion, so the next binary search sees a sorted array.
    for (const className of ownerIndex.get(file) ?? []) {
      const record = records.get(className);
      if (record === undefined || record.needsOrdering !== true) continue;
      record.needsOrdering = false;
      insertOrdered(record);
    }
    if (added === 0 && identityViolation == null) ownerIndex.delete(file);
  };

  // ------------------------------------------------------------- fallback ----

  /**
   * Discards everything and re-derives from the full contribution set.
   *
   * Taken when rule identity or constant substitution changes in a way the
   * incremental owner index cannot represent. Ordinary design-system rule
   * changes are applied through the reserved design-system owner below.
   * Fallbacks are counted and named so an unmodelled input stays visible.
   */
  const rebuildAll = (fileRules, designSystemRules, reason) => {
    // New containers, never cleared ones: `undo` still holds the previous ones.
    records = new Map();
    ownerIndex = new Map();
    applied = new Map();
    ordered = [];
    logicalFloatCount = 0;
    readers = new Map();
    readersVersion += 1;
    identityViolation = null;
    const { constantRules } = splitConstantRules(designSystemRules);
    const { constsMap, sig } = buildConsts(constantRules);
    currentConsts = constsMap;
    constSig = sig;
    designSystemRuleKeys = new Map();

    // The design system's own rules are owned by a reserved key, so a later
    // design-system change is expressed as a normal owner change and not as a
    // special case.
    for (const [className, styleObj, priority] of designSystemRules) {
      if (styleObj?.constKey != null && styleObj?.constVal != null) continue;
      addOwner(DESIGN_SYSTEM_OWNER, className, styleObj, priority, true);
      designSystemRuleKeys.set(className, {
        text: textOfRule(styleObj),
        styleObj,
        priority,
      });
    }
    for (const [file, rules] of fileRules) {
      for (const [className, styleObj, priority] of rules) {
        if (styleObj?.constKey != null && styleObj?.constVal != null) continue;
        addOwner(file, className, styleObj, priority, true);
      }
      applied.set(file, rules);
    }
    // One sort, not one insertion per rule. Inserting 10,000 rules into a
    // growing array one at a time is quadratic and would make the FALLBACK
    // slower than the thing it is a fallback for.
    ordered.sort((a, b) => compare(tupleOf(a), tupleOf(b)));
    totals.fallbacks += 1;
    totals.lastFallbackReason = reason;
    groups = [];
    lastCss = null;
  };

  // ----------------------------------------------------------- taking back ----

  /** Before a rebuild, which replaces every container and mutates none. */
  const undoOfRebuild = () => {
    const before = {
      records,
      ownerIndex,
      applied,
      ordered,
      logicalFloatCount,
      readers,
      identityViolation,
      currentConsts,
      constSig,
      designSystemRuleKeys,
    };
    return () => {
      readersVersion += 1;
      ({
        records,
        ownerIndex,
        applied,
        ordered,
        logicalFloatCount,
        readers,
        identityViolation,
        currentConsts,
        constSig,
        designSystemRuleKeys,
      } = before);
    };
  };

  /** Before an incremental update of `files`. O(the update), not O(project). */
  const undoOfUpdate = (files) => {
    const constsBefore = currentConsts;
    const designSystemBefore = designSystemRuleKeys;
    const filesBefore = files.map((file) => [file, applied.get(file)]);
    return () => {
      identityViolation = null;
      currentConsts = constsBefore;
      // Every changed owner leaves before any returns, so a rule that moved
      // between two of them never has two descriptions at once.
      for (const [file] of filesBefore) dropOwner(file);
      updateDesignSystemOwner(
        [...designSystemBefore].map(([className, { styleObj, priority }]) => [
          className,
          styleObj,
          priority,
        ]),
      );
      for (const [file, rules] of filesBefore) {
        if (rules === undefined) {
          applied.delete(file);
        } else {
          setFile(file, rules);
          applied.set(file, rules);
        }
      }
    };
  };

  const rollBack = () => {
    const takeBack = undo;
    undo = null;
    takeBack?.();
  };

  // ------------------------------------------------------------ serialize ----

  /**
   * Brings `live` up to date. It stays the same object while the names are the
   * same, so a group is written again only when one of them came or went.
   */
  const updateLive = () => {
    const declaring = [];
    // The rules of the tokens come before every rule of a class.
    for (const record of ordered) {
      if (record.priority >= 1) break;
      if (record.variables !== undefined) declaring.push(record);
    }
    if (
      liveFrom !== null &&
      liveFrom.version === readersVersion &&
      liveFrom.namesInCode === namesInCode &&
      liveFrom.declaring.length === declaring.length &&
      declaring.every((record, i) => record === liveFrom.declaring[i])
    )
      return;
    liveFrom = { version: readersVersion, namesInCode, declaring };
    const next = liveVariables(
      declaring.map(({ variables }) => variables),
      (name) => readers.has(name) || namesInCode.has(name),
    );
    count('css_live_variable_updates');
    if (sameNames(next, live)) return;
    live = next;
    transformConfig = { ...base, liveVariables: live };
  };

  const sameGroupMembers = (group, start, end) => {
    if (group.members === undefined || group.members.length !== end - start) {
      return false;
    }
    for (let i = start; i < end; i++) {
      if (group.members[i - start] !== ordered[i]) return false;
    }
    return true;
  };

  const collectGroup = (start, end, index) => {
    const parts = [];
    const seen = new Set();
    // The aggregator's own dedup: keyed by class name, and already guaranteed
    // unique here because `records` is keyed by it.
    for (let i = start; i < end; i++) {
      const record = ordered[i];
      if (seen.has(record.className)) continue;
      seen.add(record.className);
      for (const text of transform(record, index)) {
        parts.push(text);
      }
    }
    return parts.join('\n');
  };

  const layerableOf = (start, end) => {
    const parts = [];
    for (let i = start; i < end; i++) {
      if (ordered[i].priority <= 0) continue;
      for (const text of transform(ordered[i], 0)) {
        parts.push(text);
      }
    }
    return parts;
  };

  const unlayeredOf = (start, end) => {
    const parts = [];
    for (let i = start; i < end; i++) {
      if (ordered[i].priority !== 0) continue;
      for (const text of transform(ordered[i], 0)) {
        parts.push(text);
      }
    }
    return parts;
  };

  const rawUseLayers =
    typeof config === 'boolean' ? config : ((config ?? {}).useLayers ?? false);
  const useLayers = rawUseLayers !== false;
  const layerNameForIndex = (index) => {
    const prefix =
      typeof rawUseLayers === 'object' ? (rawUseLayers.prefix ?? '') : '';
    return prefix ? `${prefix}.priority${index + 1}` : `priority${index + 1}`;
  };

  /**
   * The current stylesheet.
   *
   * Split into the part that is O(changed rules) - ordering maintenance and
   * re-serialising the layer groups whose membership changed - and the part that
   * is O(bytes) - joining the group texts into the single file that is actually
   * published. The two are timed separately, because they have different
   * scaling behaviour and only one of them is a candidate for a further fix.
   */
  const serialize = () => {
    const orderStart = perfNow();
    updateLive();
    const nextGroups = [];
    let start = 0;
    for (let i = 1; i <= ordered.length; i++) {
      const boundary =
        i === ordered.length ||
        Math.floor(ordered[i].priority / 1000) !==
          Math.floor(ordered[start].priority / 1000);
      if (!boundary) continue;
      nextGroups.push({
        start,
        end: i,
        level: Math.floor(ordered[start].priority / 1000),
      });
      start = i;
    }
    // Reuse a group's text only when its MEMBERS are unchanged, so an insert
    // that moves a rule between groups re-serialises exactly the two groups it
    // touched and leaves the other thousand alone.
    const reuse = new Array(nextGroups.length).fill(false);
    if (groups.length === nextGroups.length) {
      for (let g = 0; g < nextGroups.length; g++) {
        reuse[g] =
          groups[g].text != null &&
          (nextGroups[g].level !== 0 || groups[g].live === live) &&
          sameGroupMembers(groups[g], nextGroups[g].start, nextGroups[g].end);
      }
    }
    const orderNs = perfNow() - orderStart;

    const serializeStart = perfNow();
    for (let g = 0; g < nextGroups.length; g++) {
      if (reuse[g]) {
        nextGroups[g].members = groups[g].members;
        nextGroups[g].text = groups[g].text;
        nextGroups[g].live = groups[g].live;
        nextGroups[g].wrapped = groups[g].wrapped;
        continue;
      }
      const { start: s, end: e } = nextGroups[g];
      nextGroups[g].members = ordered.slice(s, e);
      let text = collectGroup(s, e, g);
      if (useLayers) {
        // A priority level can mix rules that must stay outside layers
        // (`@property`, `@keyframes`, `@position-try` are all priority 0) with
        // rules that belong inside them (custom properties are priority 1), so
        // the group is partitioned by each rule's own priority.
        const parts = [];
        const unlayered = unlayeredOf(s, e).join('\n');
        const layerable = layerableOf(s, e).join('\n');
        if (unlayered.length > 0) parts.push(unlayered);
        if (layerable.length > 0) {
          parts.push(`@layer ${layerNameForIndex(g)}{\n${layerable}\n}`);
        }
        text = parts.join('\n');
      } else {
        text = collectGroup(s, e, g);
      }
      nextGroups[g].text = text;
      nextGroups[g].live = live;
    }

    const logicalFloatVars =
      logicalFloatCount > 0
        ? computeLogicalFloatVars(
            ordered.map((r) => [
              r.className,
              { ltr: r.ltr, rtl: r.rtl },
              r.priority,
            ]),
          )
        : '';
    const header = layerHeader(config, nextGroups.length);
    const collectedCSS = nextGroups
      .map((g) => g.text)
      // The variables can be all of a group, and none of them live.
      .filter((text) => text !== '')
      .join('\n');
    const serializeNs = perfNow() - serializeStart;
    groups = nextGroups;

    const css = logicalFloatVars + header + collectedCSS;
    const reused = Math.max(0, ordered.length - revision.rulesAdded);
    lastCss = css;
    count('css_rules_reused', reused);
    count('css_rules_added', revision.rulesAdded);
    count('css_rules_removed', revision.rulesRemoved);
    count('css_rules_refcount_changed', revision.refcountChanged);
    return {
      css,
      orderNs,
      serializeNs,
      ruleCount: ordered.length,
      ownerCount: ownerIndex.size,
      groupCount: nextGroups.length,
    };
  };

  return {
    /**
     * Brings the state to the revision being published. The caller confirms the
     * publication with `commit`; without it the next call starts again from the
     * stylesheet that is still published.
     *
     * The delta is derived here, from the contributions this state already
     * holds, and is not a parameter: the revisions between two publications
     * are not visible to the caller's last revision, so a list of "files
     * recompiled this revision" omits the work of every one that was skipped.
     *
     * @param fileRules        every covered file's current contribution. It
     *                         decides both what changed and who still owns
     *                         rules: a file stops owning them by DELETION, by
     *                         leaving the covered set, or by failing to
     *                         compile, and in each case it is absent here.
     * @param designSystemRules the design system's injected rules. Their
     *                         owner is diffed incrementally when the constant
     *                         substitution table is stable.
     * @param variablesInCode   the names of variables that the code of a page
     *                         holds. The stylesheet declares them too.
     * @param fallback         `true`, or a reason string, to rebuild.
     */
    apply({
      fileRules,
      designSystemRules,
      variablesInCode = new Set(),
      fallback = null,
    }) {
      const start = perfNow();
      rollBack();
      if (!sameNames(variablesInCode, namesInCode))
        namesInCode = variablesInCode;
      revision = {
        rulesAdded: 0,
        rulesRemoved: 0,
        refcountChanged: 0,
        orderInserted: 0,
        orderRemoved: 0,
      };
      if (identityViolation != null)
        fallback = fallback ?? 'css-rule-identity-violated';
      let nextConsts = null;
      if (fallback == null && designSystemRules != null && constSig != null) {
        const { constantRules } = splitConstantRules(designSystemRules);
        nextConsts = buildConsts(constantRules);
        if (nextConsts.sig !== constSig)
          fallback = 'design-system-constant-set';
      }
      if (fallback != null || constSig == null) {
        const reason = fallback ?? 'initial';
        undo = undoOfRebuild();
        rebuildAll(fileRules, designSystemRules, reason);
        count('css_full_fallback', 1);
        return { fallback: true, reason, ns: perfNow() - start };
      }

      // Retire every file that no longer contributes. O(files), not O(rules):
      // a project that did not change pays one lookup per file and no rule
      // work at all.
      const retired = [];
      for (const file of applied.keys())
        if (!fileRules.has(file)) retired.push(file);
      const changed = [];
      for (const [file, rules] of fileRules) {
        const before = applied.get(file);
        if (before === rules) continue;
        // Compiled again into what is already published: an edit that a later
        // revision took back, for one.
        if (before !== undefined && sameRules(before, rules))
          applied.set(file, rules);
        else changed.push(file);
      }
      undo = undoOfUpdate([...changed, ...retired]);

      if (nextConsts != null) currentConsts = nextConsts.constsMap;
      updateDesignSystemOwner(designSystemRules ?? []);
      for (const file of changed) {
        const rules = fileRules.get(file);
        setFile(file, rules);
        applied.set(file, rules);
      }
      if (identityViolation != null) {
        const reason = 'css-rule-identity-violated';
        rollBack();
        undo = undoOfRebuild();
        rebuildAll(fileRules, designSystemRules, reason);
        count('css_full_fallback', 1);
        return { fallback: true, reason, ns: perfNow() - start };
      }

      for (const file of retired) {
        dropOwner(file);
        applied.delete(file);
      }
      return { fallback: false, reason: null, ns: perfNow() - start };
    },

    /** The publication this state was last brought to is on disk. */
    commit() {
      undo = null;
    },

    serialize,

    /** Counters, for the build report and the benchmark rows. */
    stats() {
      return {
        ...revision,
        fallbacks: totals.fallbacks,
        fallbackReason: totals.lastFallbackReason,
        ruleRecords: records.size,
        ownerCount: ownerIndex.size,
        lastCss,
      };
    },

    /**
     * owner key -> the class names it owns. Exposed so a test can assert the
     * OWNERSHIP graph directly, rather than inferring it from what happened to
     * appear in the stylesheet.
     */
    ownership() {
      const out = {};
      for (const [owner, classNames] of ownerIndex) {
        out[owner] = [...classNames];
      }
      return out;
    },

    /** record -> its owners, for the shared-atom assertions. */
    ownersOf(className) {
      const record = records.get(className);
      return record == null ? null : [...record.owners];
    },

    /** Exposed for the tests: the sorted class names. */
    orderedClassNames() {
      return ordered.map((r) => r.className);
    },
  };
}

export { DESIGN_SYSTEM_OWNER };
