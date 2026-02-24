import { NextResponse } from "next/server";

export async function POST(request) {
  try {
    const { apiKey } = await request.json();
    if (!apiKey || typeof apiKey !== "string") {
      return NextResponse.json({ error: "Missing apiKey." }, { status: 400 });
    }

    const response = await fetch(
      `https://translation.googleapis.com/language/translate/v2/languages?target=en&key=${encodeURIComponent(apiKey)}`
    );
    const data = await response.json();

    if (!response.ok) {
      const message =
        data?.error?.message || "Google API key validation failed.";
      return NextResponse.json({ valid: false, error: message }, { status: 400 });
    }

    return NextResponse.json({
      valid: true,
      message: "Google API key is valid for Translation API.",
    });
  } catch (err) {
    return NextResponse.json(
      { valid: false, error: err.message || "Validation failed." },
      { status: 500 }
    );
  }
}
