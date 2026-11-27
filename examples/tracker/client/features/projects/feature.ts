import { defineFeature } from "straightedge";
import { navigation } from "../navigation/index.ts";
import { notifications } from "../notifications/index.ts";
import { session } from "../session/index.ts";
import { ui } from "../ui/index.ts";
import { projectStore } from "./store.ts";
import { ProjectCard, ProjectCards, ProjectLinks } from "./ProjectCards.tsx";

export const projects = defineFeature({
  name: "projects",
  dependsOn: [ui, navigation, notifications, session],
  stores: [projectStore],
  components: [ProjectCards, ProjectCard, ProjectLinks],
  exports: {
    /** Every project, with its counts per status. */
    projects: projectStore.state.projects,
    /** Reloads the list (live: counts change with every move). */
    reload: projectStore.tasks.loadProjects.start,
    ProjectCards,
    ProjectLinks,
  },
});
