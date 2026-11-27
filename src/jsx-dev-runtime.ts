// What the compiler calls in development mode ("jsx": "react-jsxdev"). Same behavior as jsx-runtime.ts.
import { jsx } from "./jsx-runtime.ts";
export { Fragment } from "./jsx-runtime.ts";
export type { JSX } from "./jsx-runtime.ts";

type Props = Parameters<typeof jsx>[1];

export function jsxDEV(type: Parameters<typeof jsx>[0], props: Props, key?: unknown): Node {
  return jsx(type, props, key);
}
