import { NextResponse } from "next/server";
import {
  decodeBase64Utf8,
  encodeBase64Utf8,
  translateTeluguToEnglish,
} from "@/lib/translation-core";

export async function POST(request) {
  try {
    const body = await request.json();

    const isNewContract =
      typeof body?.document_id === "string" && typeof body?.content_base64 === "string";

    const sourceText = isNewContract
      ? decodeBase64Utf8(body.content_base64)
      : String(body?.text || "");
    const documentId = isNewContract ? body.document_id : "legacy-document";
    const sourceLang = isNewContract ? body.source_lang : "te";
    const targetLang = isNewContract ? body.target_lang : "en";
    const provider = body?.provider || "free";
    const googleApiKey = body?.google_api_key || "";

    if (!sourceText.trim()) {
      return NextResponse.json({ error: "Missing text to translate." }, { status: 400 });
    }
    if (sourceLang !== "te" || targetLang !== "en") {
      return NextResponse.json(
        { error: "Only Telugu to English translation is supported." },
        { status: 400 }
      );
    }
    if (!["free", "google_v2"].includes(provider)) {
      return NextResponse.json(
        { error: "provider must be free or google_v2." },
        { status: 400 }
      );
    }
    if (provider === "google_v2" && !googleApiKey) {
      return NextResponse.json(
        { error: "google_api_key is required when provider is google_v2." },
        { status: 400 }
      );
    }

    const result = await translateTeluguToEnglish(sourceText, {
      provider,
      googleApiKey,
    });

    if (!isNewContract) {
      return NextResponse.json({
        translatedText: result.translatedText,
        chunksProcessed: result.chunksProcessed,
        originalLength: sourceText.length,
        translatedLength: result.translatedText.length,
        qualityReport: result.qualityReport,
        status: result.status,
      });
    }

    return NextResponse.json({
      document_id: documentId,
      status: result.status,
      translated_content_base64: encodeBase64Utf8(result.translatedText),
      quality_report: result.qualityReport,
      segment_trace: result.segmentTrace,
    });
  } catch (err) {
    console.error("Translation API error:", err);
    return NextResponse.json({ error: err.message || "Translation failed." }, { status: 500 });
  }
}
