import fs from "node:fs/promises";
import { POST as extractPost } from "./src/app/api/extract-text/route.js";
import { translateTeluguToEnglish } from "./src/lib/translation-core.js";

const raw = await fs.readFile("sample_telugu.txt");
const file = new File([raw], "sample_telugu.txt", { type: "text/plain" });
const formData = new FormData();
formData.append("file", file);

const extractRes = await extractPost({ formData: async () => formData });
const extractJson = await extractRes.json();
if (!extractRes.ok) {
  console.log(JSON.stringify({ step: "extract", ok: false, status: extractRes.status, body: extractJson }, null, 2));
  process.exit(1);
}

const result = await translateTeluguToEnglish(extractJson.text);
console.log(JSON.stringify({
  step: "translate",
  ok: true,
  extracted: extractJson,
  translatedText: result.translatedText,
  qualityReport: result.qualityReport,
  status: result.status,
  segments: result.segmentTrace.length
}, null, 2));
