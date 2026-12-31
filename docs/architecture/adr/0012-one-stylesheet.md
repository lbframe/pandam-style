# ADR 0012: One stylesheet for an application

Status: Accepted in [#610](https://github.com/lbframe/pandam-style/issues/610).
Date: 2026-12-31.

## Context

The compiler has always written one `styles.css` for a project, and no document said that this
is a choice. The frozen corpus expects the opposite in one assertion, `SSR-C1`: the rules of a
lazy route in a stylesheet of that route.

## Decision

An application has one stylesheet. It has the rules of every route, and the first document loads
it. A navigation loads no CSS.

## Alternatives and rationale

A stylesheet for each route would load fewer bytes first. But the order of the rules decides
which one wins: two files that a browser loads in the order of the navigation have no fixed
order, so an equal page could look different after another path. An atomic rule also serves
several routes, so a file for each route would repeat it or need a common file. And a style that
arrives after its route can be painted too late.

## Cost

The first route also loads the rules that only other routes use. On the page `ssr` of the
migrated corpus, built alone, these are 607 of 10,021 bytes, or 152 of 2,717 bytes with gzip
(measured on 2026-12-31). The cost grows with the rules that no other route has: a rule that two
routes share is there once.

## Consequences and acceptance evidence

`SSR-C1` keeps its bytes in the corpus and is
[amended](../../research/ce-15.2-proof-matrix.md#cap-45). The amendment names the cost. A test
finds each declaration of the second route by an element of that route, and
[CE-14.2](../../research/ce-14.2-comparison.md) compares its computed styles in Chromium.
