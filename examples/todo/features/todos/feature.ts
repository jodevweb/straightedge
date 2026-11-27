import { defineFeature } from "straightedge";
import { filters } from "../filters/index.ts";
import { notifications } from "../notifications/index.ts";
import { ui } from "../ui/index.ts";
import { navigation } from "../navigation/index.ts";
import { todoStore } from "./store.ts";
import { NewTodoForm } from "./components/NewTodoForm.tsx";
import { TodoFooter } from "./components/TodoFooter.tsx";
import { TodoItem } from "./components/TodoItem.tsx";
import { TodoList } from "./components/TodoList.tsx";
import { TaskDetails } from "./components/TaskDetails.tsx";

export const todos = defineFeature({
  name: "todos",
  dependsOn: [filters, notifications, ui, navigation],
  stores: [todoStore],
  components: [NewTodoForm, TodoList, TodoItem, TodoFooter, TaskDetails],
  exports: { NewTodoForm, TodoList, TodoFooter, TaskDetails },
});
