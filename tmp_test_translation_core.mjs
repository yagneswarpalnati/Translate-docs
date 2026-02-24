import fs from "node:fs/promises";
import { translateTeluguToEnglish } from "./src/lib/translation-core.js";

const text = (await fs.readFile("sample_telugu.txt", "utf-8")).trim();
const result = await translateTeluguToEnglish(text);
console.log(JSON.stringify({
  sourceText: text,
  translatedText: result.translatedText,
  qualityReport: result.qualityReport,
  status: result.status,
  segments: result.segmentTrace.length
}, null, 2));
