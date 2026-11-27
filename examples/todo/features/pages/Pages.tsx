import { component, match } from "straightedge";
import { navigation } from "../navigation/index.ts";
import { ui } from "../ui/index.ts";
import { notifications } from "../notifications/index.ts";
import { filters } from "../filters/index.ts";
import { todos } from "../todos/index.ts";

const { Card } = ui.exports;
const { Link } = navigation.exports;
const { NotificationList } = notifications.exports;
const { FilterBar } = filters.exports;
const { NewTodoForm, TodoList, TodoFooter, TaskDetails } = todos.exports;

/** Picks the page from the URL. Every route must have its page: match() is checked by TypeScript. */
export const Pages = component({
  name: "Pages",
  reads: { route: navigation.exports.route },

  view: ({ read }) => (
    <div>
      <NotificationList />
      {match(() => read.route.get(), "name", {
        list: () => (
          <Card title="Tasks">
            <NewTodoForm />
            <FilterBar />
            <TodoList />
            <TodoFooter />
          </Card>
        ),
        task: (route) => (
          <Card title="Task">
            <TaskDetails id={route.params.id} />
          </Card>
        ),
        notFound: (route) => (
          <Card title="Page not found">
            <p>
              Nothing at {route.params.path}. <Link to={{ name: "list" }}>Back to the tasks</Link>
            </p>
          </Card>
        ),
      })}
    </div>
  ),
});
