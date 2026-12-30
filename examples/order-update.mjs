// Tell a customer about an order, and handle the unclear case properly.
import need from "needkit";

try {
  await need("message.send", { to: "Ravi", text: "Your order is on the way" });
} catch (e) {
  if (e.outcome === "unknown") console.error(`Check ${e.provider} before sending again: ${e.message}`);
  else console.error(`Not sent, so it is safe to try later: ${e.message}`);
}
