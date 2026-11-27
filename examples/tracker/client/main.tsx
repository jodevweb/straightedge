// App assembly. This file holds no logic: it places the features in the page.
// Everything else lives in features/ (checked by `npm run check:tracker`).

import { journal, mount } from "straightedge";
import { pages } from "./features/pages/index.ts";

const { Pages } = pages.exports;

// Before mount: the first loads must show up in the journal (the dev bar's Journal button shows it).
journal.enable();

mount(document.getElementById("app"), () => <Pages />);
