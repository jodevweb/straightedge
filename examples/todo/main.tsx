// App assembly. This file holds no logic: it places the features
// in the page. Everything else lives in features/ (checked by `npm run check`).

import { mount, journal } from "straightedge";
import { JournalPanel } from "straightedge/devtools";
import { pages } from "./features/pages/index.ts";

const { Pages } = pages.exports;

// Before mount: the initial load must show up in the journal.
journal.enable({ console: true });

// The pages, picked from the URL (see features/pages).
mount(document.getElementById("app"), () => <Pages />);

// Framework devtools: a live view of the journal. Remove these lines (and the import) to leave them out.
mount(document.getElementById("journal"), () => <JournalPanel />);
