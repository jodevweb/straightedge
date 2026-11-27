import { defineFeature } from "straightedge";
import { router } from "./router.ts";

export const navigation = defineFeature({
  name: "navigation",
  stores: [router],
  components: [router.Link],
  exports: {
    /** The current page: { name: "board", params: { key: "WEB" } }, etc. */
    route: router.state.route,
    /** Goes to a page: go({ name: "issue", params: { ref: "WEB-12" } }). */
    go: router.actions.go,
    /** A link to a page: a real <a href> (open in a new tab works), without a page reload. */
    Link: router.Link,
  },
});
