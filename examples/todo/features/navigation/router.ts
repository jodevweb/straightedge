import { createRouter } from "../../../../src/index.ts";

/** The app's pages. A URL that matches none of them is the notFound route. */
export const router = createRouter({
  name: "router",
  base: "/",
  routes: {
    list: "/",
    task: "/tasks/:id",
  },
});
