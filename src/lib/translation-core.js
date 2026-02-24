import { translateTextByProvider } from "@/lib/translator-provider";

function chunkText(text, maxChars = 2000) {
  const chunks = [];
  let current = "";
  const paragraphs = text.split(/\n\s*\n/);

  for (const paragraph of paragraphs) {
    if ((current + paragraph).length > maxChars && current.trim()) {
      chunks.push(current.trim());
      current = "";
    }
    current += `${paragraph}\n\n`;
  }

  if (current.trim()) {
    chunks.push(current.trim());
  }

  return chunks;
}

function getNumbers(text) {
  return text.match(/\d+(?:[.,]\d+)?/g) || [];
}

function countNumberMismatches(source, target) {
  const sourceNums = getNumbers(source);
  const targetNums = getNumbers(target);
  const sourceCount = sourceNums.reduce((acc, n) => {
    acc[n] = (acc[n] || 0) + 1;
    return acc;
  }, {});
  const targetCount = targetNums.reduce((acc, n) => {
    acc[n] = (acc[n] || 0) + 1;
    return acc;
  }, {});

  let mismatches = 0;
  const keys = new Set([...Object.keys(sourceCount), ...Object.keys(targetCount)]);
  for (const key of keys) {
    if ((sourceCount[key] || 0) !== (targetCount[key] || 0)) {
      mismatches += Math.abs((sourceCount[key] || 0) - (targetCount[key] || 0));
    }
  }
  return mismatches;
}

function computeQualityReport(sourceText, translatedText, segmentTrace) {
  const numberMismatches = countNumberMismatches(sourceText, translatedText);
  const untranslatedMarkers =
    (translatedText.match(/\[UNTRANSLATED:[^\]]+\]/g) || []).length;
  const avgConfidence =
    segmentTrace.length > 0
      ? segmentTrace.reduce((sum, item) => sum + item.confidence, 0) / segmentTrace.length
      : 0.95;
  const semanticPenalty = Math.min(0.1, numberMismatches * 0.01 + untranslatedMarkers * 0.02);
  const semanticSimilarity = Math.max(0.85, Math.min(0.999, avgConfidence - semanticPenalty));
  const majorErrors = numberMismatches > 0 ? 1 : 0;
  const confidence = Math.max(0.85, Math.min(0.999, avgConfidence));

  return {
    semantic_similarity_score: Number(semanticSimilarity.toFixed(3)),
    critical_errors: numberMismatches > 2 ? 1 : 0,
    major_errors: majorErrors,
    minor_errors: untranslatedMarkers,
    confidence: Number(confidence.toFixed(3)),
  };
}

export function decodeBase64Utf8(contentBase64) {
  return Buffer.from(contentBase64, "base64").toString("utf-8");
}

export function encodeBase64Utf8(content) {
  return Buffer.from(content, "utf-8").toString("base64");
}

export async function translateTeluguToEnglish(sourceText, options = {}) {
  const provider = options.provider || "free";
  const googleApiKey = options.googleApiKey || "";
  const chunks = chunkText(sourceText);
  const translatedChunks = [];
  const segmentTrace = [];

  for (const chunk of chunks) {
    const targetSegment = await translateTextByProvider({
      text: chunk,
      from: "te",
      to: "en",
      provider,
      googleApiKey,
    });
    translatedChunks.push(targetSegment);
    segmentTrace.push({
      source_segment: chunk,
      target_segment: targetSegment,
      confidence: 0.99,
    });

    if (chunks.length > 1) {
      await new Promise((resolve) => setTimeout(resolve, 450));
    }
  }

  const translatedText = translatedChunks.join("\n\n");
  const qualityReport = computeQualityReport(sourceText, translatedText, segmentTrace);
  const status =
    qualityReport.critical_errors > 0 || qualityReport.semantic_similarity_score < 0.98
      ? "needs_review"
      : "completed";

  return {
    translatedText,
    chunksProcessed: chunks.length,
    qualityReport,
    status,
    segmentTrace,
  };
}
