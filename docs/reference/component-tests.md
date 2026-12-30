# Component tests with Vitest

Qualified: Vitest `4.1.11` on Vite `8.3.1`, with `@vitejs/plugin-react` `6.1.1`, React
`19.2.0`, `@testing-library/react` `16.3.3`, `@testing-library/dom` `10.4.2` and `jsdom`
`28.1.0`, on Node `22.22.0`. Not qualified: another version, the browser mode, coverage, another
DOM library, and Vitest beside Next or Rsbuild.

## Configuration

Vitest reads the Vite configuration of the application. Keep `pandamstyle()` as it is and add
`test`. Never mock the generated module or the compiler.

```js
import { pandamstyle } from '@pandamstyle/vite';

export default {
  // Beside the other plugins of the application, such as `react()`.
  plugins: [
    pandamstyle({ definition: './design.pandamstyle.config.js', roots: ['./src'] }),
  ],
  test: { environment: 'jsdom', css: true, setupFiles: ['./test/setup.js'] },
};
```

`test/setup.js` has `import '../.pandamstyle/styles.css';`, and `afterEach(cleanup)` with the
`cleanup` of React Testing Library. It stays outside `roots`: a covered file cannot import a
stylesheet. The first run needs no build before it.

## A test

A test file can be below `roots`. This one, `src/button.test.jsx`, imports `Button`, `render`
and `screen` of React Testing Library, `expect` and `test` of `vitest`, and `props` and
`recipes` of the generated module:

```jsx fragment:page
test('the small button has its variant', () => {
  render(<Button size="sm" />);
  const { className } = screen.getByRole('button', { name: 'Send' });
  expect(className).toBe(props(recipes.button({ size: 'sm' })).className);
});
```

Compare with what the design system gives. Never type a class: it changes with the definition.
A value outside the variants throws `PMS_INVALID_VARIANT_VALUE`.

## What a test proves

| It proves | It does not prove |
| --- | --- |
| The compiler accepts every source below `roots`. One refused file fails each test file that runs, with its diagnostic | That the application builds: run the build |
| The component selects this variant, theme or style | What a user sees. jsdom is no browser: it has no layout, no media query, and gives `var(--x1abc)` for a value |
| With `css: true` and the import above, that a rule is in the stylesheet | That the rule wins, or which color or size it gives. Look at the page in a browser |

Without `css: true` the import gives an empty stylesheet. The classes are the same.

## Watch mode

A test runs again after a save of its component, of the definition, or of a project module that
the definition imports. After a refused save it fails with the diagnostic until the correction.

- When the first run is already refused, Vitest does not know yet what the tests import. After the
  correction, press `r` or save the test.
- A module of an installed package that the definition imports needs a new start.

## One owner for one output directory

- A development server owns `outDir`. A test run beside it fails with `PMS_INVALID_REVISION`,
  "Another process holds this output directory lease". Stop the server, then run the tests.
- Two projects of a workspace each need their own Vite root and output, as two packages have.
  Two on one root fail with "Another active Project Service session owns this output directory". Use
  one project there, and `// @vitest-environment node` in the files that need another environment.
