import { createRouter } from "straightedge";

/** The Tracker's pages. A URL that matches none of them is the notFound route. */
export const router = createRouter({
  name: "router",
  base: "/",
  routes: {
    overview: "/",
    board: "/projects/:key",
    issue: "/issues/:ref",
    mine: "/me",
  },
});
