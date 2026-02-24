import { NextResponse } from "next/server";
import {
  decodeBase64Utf8,
  encodeBase64Utf8,
  translateTeluguToEnglish,
} from "@/lib/translation-core";
import { validateJsonSchema } from "@/lib/json-schema-validator";

const requestSchema = {
  type: "object",
  required: ["document_id", "content_base64", "source_lang", "target_lang"],
  additionalProperties: false,
  properties: {
    document_id: { type: "string" },
    content_base64: { type: "string" },
    source_lang: { type: "string", enum: ["te"] },
    target_lang: { type: "string", enum: ["en"] },
    file_type: { type: "string" },
    strict_mode: { type: "boolean" },
    provider: { type: "string", enum: ["free", "google_v2"] },
    google_api_key: { type: "string" },
  },
};

const responseSchema = {
  type: "object",
  required: ["document_id", "status", "translated_content_base64", "quality_report"],
  additionalProperties: false,
  properties: {
    document_id: { type: "string" },
    status: { type: "string", enum: ["completed", "failed", "needs_review"] },
    translated_content_base64: { type: "string" },
    quality_report: {
      type: "object",
      required: [
        "semantic_similarity_score",
        "critical_errors",
        "major_errors",
        "minor_errors",
        "confidence",
      ],
      additionalProperties: false,
      properties: {
        semantic_similarity_score: { type: "number" },
        critical_errors: { type: "integer" },
        major_errors: { type: "integer" },
        minor_errors: { type: "integer" },
        confidence: { type: "number" },
      },
    },
    segment_trace: {
      type: "array",
      items: {
        type: "object",
        required: ["source_segment", "target_segment", "confidence"],
        additionalProperties: false,
        properties: {
          source_segment: { type: "string" },
          target_segment: { type: "string" },
          confidence: { type: "number" },
        },
      },
    },
  },
};

export async function POST(request) {
  try {
    const body = await request.json();
    const reqValidation = validateJsonSchema(body, requestSchema);
    if (!reqValidation.valid) {
      return NextResponse.json(
        {
          error: "Invalid request payload.",
          details: reqValidation.errors,
        },
        { status: 400 }
      );
    }

    const sourceText = decodeBase64Utf8(body.content_base64);
    if (!sourceText.trim()) {
      return NextResponse.json({ error: "Decoded content is empty." }, { status: 400 });
    }
    const provider = body.provider || "free";
    const googleApiKey = body.google_api_key || "";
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
    const response = {
      document_id: body.document_id,
      status: result.status,
      translated_content_base64: encodeBase64Utf8(result.translatedText),
      quality_report: result.qualityReport,
      segment_trace: result.segmentTrace,
    };

    const resValidation = validateJsonSchema(response, responseSchema);
    if (!resValidation.valid) {
      return NextResponse.json(
        {
          error: "Response schema validation failed.",
          details: resValidation.errors,
        },
        { status: 500 }
      );
    }

    return NextResponse.json(response);
  } catch (err) {
    console.error("v1 translation route error:", err);
    return NextResponse.json({ error: err.message || "Translation failed." }, { status: 500 });
  }
}
