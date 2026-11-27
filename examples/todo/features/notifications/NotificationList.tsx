import { component, each } from "straightedge";
import { ui } from "../ui/index.ts";
import { notificationStore } from "./store.ts";
import { styles } from "./styles.ts";

const { state, actions } = notificationStore;
const { LinkButton } = ui.exports;

export const NotificationList = component({
  name: "NotificationList",
  reads: { messages: state.messages },
  calls: { dismiss: actions.dismiss },

  view: ({ read, call }) => (
    <div class={styles.list} role="status">
      {each(() => read.messages.get(), {
        key: (message) => message.id,
        render: (message) => (
          <div class={styles.notification}>
            <span>{() => message.get().text}</span>
            <LinkButton label="Dismiss" onClick={() => call.dismiss(message.peek().id)} />
          </div>
        ),
      })}
    </div>
  ),
});
