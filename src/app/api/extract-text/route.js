import { NextResponse } from "next/server";
import mammoth from "mammoth";
import { createWorker } from "tesseract.js";
import { PDFParse } from "pdf-parse";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const runtime = "nodejs";
export const maxDuration = 300;

const pdfWorkerPath = path.join(
  process.cwd(),
  "node_modules",
  "pdf-parse",
  "dist",
  "pdf-parse",
  "web",
  "pdf.worker.mjs"
);
PDFParse.setWorker(pathToFileURL(pdfWorkerPath).href);

const tesseractWorkerPath = path.join(
  process.cwd(),
  "node_modules",
  "tesseract.js",
  "src",
  "worker-script",
  "node",
  "index.js"
);

async function createNodeOcrWorker() {
  return createWorker("tel+eng", 1, {
    workerPath: tesseractWorkerPath,
    logger: () => {},
  });
}

function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function hasHighPrivateUseUnicodeRatio(text) {
  if (!text) return false;
  const chars = Array.from(text);
  if (chars.length === 0) return false;
  const privateUseCount = chars.filter((ch) => {
    const cp = ch.codePointAt(0);
    return cp >= 0xe000 && cp <= 0xf8ff;
  }).length;
  return privateUseCount / chars.length > 0.02;
}

async function extractPdfTextWithOcr(buffer) {
  const parser = new PDFParse({ data: buffer });
  const screenshots = await parser.getScreenshot({
    scale: 2,
    imageDataUrl: false,
    imageBuffer: true,
  });
  await parser.destroy();

  const worker = await createNodeOcrWorker();
  const pageTexts = [];
  try {
    for (const page of screenshots?.pages || []) {
      const { data } = await worker.recognize(page.data);
      pageTexts.push((data?.text || "").trim());
    }
  } finally {
    await worker.terminate();
  }

  return {
    text: pageTexts.filter(Boolean).join("\n\n").trim(),
    pages: screenshots?.pages?.length || 1,
  };
}

export async function POST(request) {
  try {
    const formData = await request.formData();
    const file = formData.get("file");

    if (!file) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }

    const fileName = file.name.toLowerCase();
    const buffer = Buffer.from(await file.arrayBuffer());

    let extractedText = "";
    let pages = 1;

    if (fileName.endsWith(".txt")) {
      extractedText = buffer.toString("utf-8");
    } else if (fileName.endsWith(".md")) {
      extractedText = buffer.toString("utf-8");
    } else if (fileName.endsWith(".html") || fileName.endsWith(".htm")) {
      extractedText = stripHtml(buffer.toString("utf-8"));
    } else if (fileName.endsWith(".docx")) {
      const docx = await mammoth.extractRawText({ buffer });
      extractedText = docx.value?.trim() || "";
    } else if (fileName.endsWith(".pdf")) {
      try {
        const parser = new PDFParse({ data: buffer });
        const data = await parser.getText();
        await parser.destroy();
        extractedText = data?.text?.trim() || "";
        pages = data?.total || 1;

        if (extractedText.length < 50) {
          const ocr = await extractPdfTextWithOcr(buffer);
          extractedText = ocr.text;
          pages = ocr.pages;
        }

        if (hasHighPrivateUseUnicodeRatio(extractedText)) {
          const ocr = await extractPdfTextWithOcr(buffer);
          extractedText = ocr.text;
          pages = ocr.pages;
        }
      } catch {
        const ocr = await extractPdfTextWithOcr(buffer);
        extractedText = ocr.text;
        pages = ocr.pages;
      }
    } else {
      return NextResponse.json(
        {
          error:
            "Unsupported file format. Supported server formats: txt, md, html, docx, pdf.",
        },
        { status: 400 }
      );
    }

    if (!extractedText || !extractedText.trim()) {
      return NextResponse.json(
        { error: "No text could be extracted from the document." },
        { status: 400 }
      );
    }

    return NextResponse.json({
      text: extractedText.trim(),
      pages,
      characters: extractedText.trim().length,
      extractionMode: fileName.endsWith(".pdf") ? "pdf_parse_or_ocr" : "direct",
    });
  } catch (err) {
    console.error("Extraction route error:", err);
    return NextResponse.json(
      { error: "Failed to process the uploaded file: " + err.message },
      { status: 500 }
    );
  }
}
