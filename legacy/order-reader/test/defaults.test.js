import assert from "node:assert/strict";
import { applyDefaults, defaultQty } from "../lib/defaults.js";

// values taken from invoice 71179 (form 0263/0265)
assert.equal(defaultQty("635"), "12");
assert.equal(defaultQty("6066"), "60");
assert.equal(defaultQty("4581"), "30");
assert.equal(defaultQty("5426-999"), "12"); // unknown variant, all 5426-xx are 12
assert.equal(defaultQty("3359"), "");       // not in catalog

const out = applyDefaults([
  { sku: "574", quantity: "" },
  { sku: "2315", quantity: "24" },
  { sku: "3359", quantity: "" },
]);
assert.equal(out[0].quantity, "18");
assert.match(out[0].note, /קטלוג/);
assert.equal(out[1].quantity, "24");
assert.equal(out[2].quantity, "");
assert.match(out[2].note, /אין כמות רגילה/);

console.log("בדיקות כמות רגילה עברו ✓");
