import { translate as freeTranslate } from "@vitalets/google-translate-api";

async function translateWithGoogleV2ApiKey(text, from, to, apiKey) {
  const response = await fetch(
    `https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        q: text,
        source: from,
        target: to,
        format: "text",
      }),
    }
  );
  const data = await response.json();
  if (!response.ok) {
    const message =
      data?.error?.message || `Google translation failed with status ${response.status}`;
    throw new Error(message);
  }
  return data?.data?.translations?.[0]?.translatedText || "";
}

async function translateWithFreeProvider(text, from, to) {
  const res = await freeTranslate(text, { from, to });
  return res.text || "";
}

export async function translateTextByProvider({
  text,
  from = "te",
  to = "en",
  provider = "free",
  googleApiKey = "",
}) {
  if (provider === "google_v2") {
    if (!googleApiKey) {
      throw new Error("Google API key is required for provider google_v2.");
    }
    return translateWithGoogleV2ApiKey(text, from, to, googleApiKey);
  }
  return translateWithFreeProvider(text, from, to);
}
