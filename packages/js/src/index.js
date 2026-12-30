import { createNeed } from "./node.js";

let shared;
/** Do something by name: `await need("message.send", { to: "Ravi", text: "Order ready" })`. */
export async function need(name, input, options) {
  shared ??= createNeed();
  return shared.need(name, input, options);
}
export default need;
export { createNeed } from "./node.js";
export { Need } from "./core.js";
export { NeedError, TransportError } from "./errors.js";
