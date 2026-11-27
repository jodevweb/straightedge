import { defineFeature } from "straightedge";
import { router } from "./router.ts";

export const navigation = defineFeature({
  name: "navigation",
  stores: [router],
  components: [router.Link],
  exports: {
    /** The current page: { name: "task", params: { id } }, etc. */
    route: router.state.route,
    /** Goes to a page: go({ name: "task", params: { id } }). */
    go: router.actions.go,
    /** A link to a page: a real <a href>, without a page reload. */
    Link: router.Link,
  },
});
