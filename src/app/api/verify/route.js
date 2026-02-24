import { NextResponse } from "next/server";

// Verification pass using LLM to check translation accuracy
async function verifyWithOpenAI(originalText, translatedText, apiKey) {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: "gpt-4o",
      temperature: 0.1,
      messages: [
        {
          role: "system",
          content: `You are a bilingual Telugu-English expert reviewer specializing in Indian land revenue and legal documents.

Your task is to VERIFY and CORRECT a machine translation of a Telugu document to English.

REVIEW CHECKLIST:
1. MEANING: Does every sentence preserve the exact meaning of the original Telugu?
2. COMPLETENESS: Is any content from the original skipped or omitted?
3. PROPER NOUNS: Are all person names, village names, mandal names, district names correctly transliterated?
4. NUMBERS: Are ALL survey numbers, plot numbers, khasra numbers, dates, areas, and measurements exactly preserved?
5. LEGAL TERMS: Are Indian land/legal terms correctly translated (patta, adangal, khata, jamabandi, etc.)?
6. FORMATTING: Is the paragraph structure of the original maintained?

OUTPUT: Return ONLY the corrected English translation. If the translation is already perfect, return it as-is. Do NOT add any notes, explanations, or metadata.`,
        },
        {
          role: "user",
          content: `ORIGINAL TELUGU TEXT:\n${originalText}\n\nMACHINE TRANSLATION TO VERIFY:\n${translatedText}\n\nPlease verify and return the corrected English translation:`,
        },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenAI verification failed: ${response.status}`);
  }

  const data = await response.json();
  return data.choices[0].message.content;
}

async function verifyWithGemini(originalText, translatedText, apiKey) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: `You are a bilingual Telugu-English expert reviewer specializing in Indian land revenue and legal documents.

Your task is to VERIFY and CORRECT a machine translation of a Telugu document to English.

REVIEW CHECKLIST:
1. MEANING: Does every sentence preserve the exact meaning of the original Telugu?
2. COMPLETENESS: Is any content from the original skipped or omitted?
3. PROPER NOUNS: Are all person names, village names, mandal names, district names correctly transliterated?
4. NUMBERS: Are ALL survey numbers, plot numbers, khasra numbers, dates, areas, and measurements exactly preserved?
5. LEGAL TERMS: Are Indian land/legal terms correctly translated (patta, adangal, khata, jamabandi, etc.)?
6. FORMATTING: Is the paragraph structure of the original maintained?

OUTPUT: Return ONLY the corrected English translation. If the translation is already perfect, return it as-is. Do NOT add any notes, explanations, or metadata.

ORIGINAL TELUGU TEXT:
${originalText}

MACHINE TRANSLATION TO VERIFY:
${translatedText}

Please verify and return the corrected English translation:`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 8192,
        },
      }),
    }
  );

  if (!response.ok) {
    throw new Error(`Gemini verification failed: ${response.status}`);
  }

  const data = await response.json();
  return data.candidates[0].content.parts[0].text;
}

// For Google provider, use Gemini for verification (since Google Translate is NMT, not LLM)
async function verifyWithGoogleFallback(originalText, translatedText, apiKey) {
  // When using Google Translate as primary, we use a re-translation check
  // Translate the English back to Telugu and compare
  const backTranslateResponse = await fetch(
    `https://translation.googleapis.com/language/translate/v2?key=${apiKey}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        q: translatedText,
        source: "en",
        target: "te",
        format: "text",
      }),
    }
  );

  if (!backTranslateResponse.ok) {
    throw new Error("Back-translation verification failed");
  }

  // For Google provider, we return the original translation
  // since we don't have an LLM to do intelligent verification
  // The back-translation could be used for comparison in the future
  return translatedText;
}

export async function POST(request) {
  try {
    const { originalText, translatedText, provider, apiKey } =
      await request.json();

    if (!originalText || !translatedText) {
      return NextResponse.json(
        { error: "Missing required fields" },
        { status: 400 }
      );
    }

    // Free-flow fallback: if no paid provider key is provided, skip external verification.
    if (!apiKey) {
      return NextResponse.json({
        verifiedText: translatedText,
        provider: "none",
        skipped: true,
      });
    }

    let verifiedText;

    // Truncate for verification if text is very large (LLM context limits)
    const maxLen = 12000;
    const origTruncated =
      originalText.length > maxLen
        ? originalText.slice(0, maxLen) + "\n...[truncated for verification]"
        : originalText;
    const transTruncated =
      translatedText.length > maxLen
        ? translatedText.slice(0, maxLen) + "\n...[truncated for verification]"
        : translatedText;

    switch (provider) {
      case "openai":
        verifiedText = await verifyWithOpenAI(
          origTruncated,
          transTruncated,
          apiKey
        );
        // If truncated, append the rest of the original translation
        if (translatedText.length > maxLen) {
          verifiedText += translatedText.slice(maxLen);
        }
        break;

      case "gemini":
        verifiedText = await verifyWithGemini(
          origTruncated,
          transTruncated,
          apiKey
        );
        if (translatedText.length > maxLen) {
          verifiedText += translatedText.slice(maxLen);
        }
        break;

      case "google":
        // Google Translate doesn't have an LLM verification path
        // Just return the translation as-is
        verifiedText = translatedText;
        break;

      default:
        verifiedText = translatedText;
    }

    return NextResponse.json({
      verifiedText,
      provider,
    });
  } catch (err) {
    console.error("Verification error:", err);
    // If verification fails gracefully, return original translation
    return NextResponse.json(
      { error: err.message || "Verification failed" },
      { status: 500 }
    );
  }
}
