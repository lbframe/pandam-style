/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Hydrates the document that the server rendered, and shows the other route
// without a new document. The second route is a chunk of its own.

import { useEffect, useState } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { SsrApp, home } from './Ssr.jsx';

const ROUTES = {
  '/': async () => home,
  '/settings': async () => (await import('./SsrSettings.jsx')).route,
};
const entry = new URL(import.meta.url).pathname;

function App({ first }) {
  const [shown, setShown] = useState(first);
  useEffect(() => {
    const show = async () => {
      const path = window.location.pathname;
      const route = await ROUTES[path]();
      setShown({ path, ...route });
    };
    const click = (event) => {
      const link = event.target.closest('a');
      if (link == null) return;
      event.preventDefault();
      window.history.pushState(null, '', link.href);
      show();
    };
    document.addEventListener('click', click);
    window.addEventListener('popstate', show);
    performance.mark('hydrated');
    return () => {
      document.removeEventListener('click', click);
      window.removeEventListener('popstate', show);
    };
  }, []);
  const { path, title, Main } = shown;
  return <SsrApp Main={Main} entry={entry} path={path} title={title} />;
}

const start = window.location.pathname;
ROUTES[start]().then((route) =>
  hydrateRoot(document, <App first={{ path: start, ...route }} />, {
    onRecoverableError: (error) => console.error(error),
  }),
);
