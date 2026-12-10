import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { SYSTEM_PROMPT } from "./prompt.js";

const LineSchema = z.object({
  side: z.enum(["right", "left"]),
  page: z.number().int(),
  row: z.number().int(),
  raw: z.string(),
  sku: z.string(),
  quantity: z.string(),
  price: z.string(),
  discount: z.string(),
  uncertain: z.boolean(),
  note: z.string(),
});

const OrderSchema = z.object({
  lines: z.array(LineSchema),
  general_notes: z.string(),
});

let client;
function getClient() {
  client ??= new Anthropic();
  return client;
}

/**
 * files: [{ buffer, mimetype }] - pages of a single order, in order.
 * Returns { lines, general_notes }.
 */
export async function readOrder(files) {
  const content = [];
  files.forEach((f, i) => {
    content.push({ type: "text", text: `עמוד ${i + 1}:` });
    const data = f.buffer.toString("base64");
    if (f.mimetype === "application/pdf") {
      content.push({
        type: "document",
        source: { type: "base64", media_type: "application/pdf", data },
      });
    } else {
      content.push({
        type: "image",
        source: { type: "base64", media_type: f.mimetype, data },
      });
    }
  });
  content.push({
    type: "text",
    text: "קרא את טופס ההזמנה לפי ההנחיות והחזר את כל השורות.",
  });

  const response = await getClient().messages.parse({
    model: process.env.CLAUDE_MODEL || "claude-opus-5-5",
    max_tokens: 32000,
    system: SYSTEM_PROMPT,
    output_config: {
      effort: "high",
      format: zodOutputFormat(OrderSchema),
    },
    messages: [{ role: "user", content }],
  });

  if (response.stop_reason === "refusal") {
    throw new Error("המודל סירב לקרוא את הטופס. נסו תמונה אחרת.");
  }
  if (response.stop_reason === "max_tokens") {
    throw new Error("ההזמנה ארוכה מדי לקריאה אחת. נסו לשלוח פחות עמודים בכל פעם.");
  }
  if (!response.parsed_output) {
    throw new Error("לא התקבלה תשובה תקינה מהמודל. נסו שוב.");
  }
  return response.parsed_output;
}
