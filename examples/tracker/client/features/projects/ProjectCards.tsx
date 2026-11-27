import { component, each, when } from "straightedge";
import type { ReadonlySignal } from "straightedge";
import { STATUSES, STATUS_LABELS } from "../../../shared/schemas.ts";
import type { Project, Status } from "../../../shared/schemas.ts";
import { navigation } from "../navigation/index.ts";
import { ui } from "../ui/index.ts";
import { projectStore } from "./store.ts";
import { styles } from "./styles.ts";

const { state, tasks } = projectStore;
const { Link } = navigation.exports;
const { EmptyState, Spinner } = ui.exports;

/** ["todo", "todo", "doing", ...]: one entry per issue, in status order. */
function segmentsOf(project: Project): readonly { readonly key: string; readonly status: Status }[] {
  return STATUSES.flatMap((status) =>
    Array.from({ length: project.counts[status] }, (_, index) => ({ key: `${status}-${index}`, status }))
  );
}

export const ProjectCard = component({
  name: "ProjectCard",
  view: (_context, { project }: { project: ReadonlySignal<Project> }) => (
    <li>
      <Link to={{ name: "board", params: { key: project.peek().key } }} class={styles.card}>
        <div class={styles.head}>
          <span class={styles.key}>{() => project.get().key}</span>
          <span class={styles.name}>{() => project.get().name}</span>
        </div>
        <p class={styles.description}>{() => project.get().description}</p>
        <div class={styles.strip} aria-hidden="true">
          {each(() => segmentsOf(project.get()), {
            key: (segment) => segment.key,
            render: (segment) => <span class={[styles.segment, styles[segment.peek().status]]} />,
          })}
        </div>
        <div class={styles.legend}>
          {STATUSES.map((status) => (
            <span class={styles.legendItem}>
              <span class={[styles.swatch, styles[status]]} aria-hidden="true" />
              {STATUS_LABELS[status]}
              <span class={styles.count}>{() => project.get().counts[status]}</span>
            </span>
          ))}
        </div>
      </Link>
    </li>
  ),
});

/** The overview's project cards: name, description, and where its issues stand. */
export const ProjectCards = component({
  name: "ProjectCards",
  reads: { projects: state.projects, loadStatus: tasks.loadProjects.status },
  calls: { load: tasks.loadProjects.start },

  view: ({ read, call }) => {
    call.load(); // every visit: counts move all the time; what is loaded stays on screen meanwhile
    return when(
      () => read.projects.get().length === 0,
      () =>
        when(
          () => read.loadStatus.get().phase === "error",
          () => <EmptyState title="No projects to show." />,
          () => <Spinner label="Loading projects…" />
        ),
      () => (
        <ul class={styles.grid} aria-label="Projects">
          {each(() => read.projects.get(), { key: (project) => project.id, render: (project) => <ProjectCard project={project} /> })}
        </ul>
      )
    );
  },
});

/** The header's links to every project board. */
export const ProjectLinks = component({
  name: "ProjectLinks",
  reads: { projects: state.projects, loadStatus: tasks.loadProjects.status },
  calls: { load: tasks.loadProjects.start },

  view: ({ read, call }) => {
    if (read.loadStatus.peek().phase === "idle") call.load();
    return each(() => read.projects.get(), {
      key: (project) => project.id,
      render: (project) => (
        <Link to={{ name: "board", params: { key: project.peek().key } }} class={styles.navLink}>
          {() => project.get().name}
          <span class={styles.navKey}>{() => project.get().key}</span>
        </Link>
      ),
    });
  },
});

