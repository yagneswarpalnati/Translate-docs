import { NextResponse } from "next/server";
import { Document, Packer, Paragraph, TextRun } from "docx";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { createWorker } from "tesseract.js";
import { PDFParse } from "pdf-parse";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { translateTextByProvider } from "@/lib/translator-provider";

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

function splitParagraphs(text) {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function wrapParagraphByChars(text, maxChars) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let current = "";
  for (const word of words) {
    if ((`${current} ${word}`).trim().length > maxChars && current) {
      lines.push(current.trim());
      current = word;
    } else {
      current += ` ${word}`;
    }
  }
  if (current.trim()) lines.push(current.trim());
  return lines;
}

function wrapTextToWidth(text, font, fontSize, maxWidth, maxLines = 3) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    current = word;
    if (lines.length >= maxLines - 1) break;
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === 0) lines.push(text.slice(0, 120));
  return lines;
}

async function buildDocx(translatedText) {
  const paragraphs = splitParagraphs(translatedText);
  const doc = new Document({
    sections: [
      {
        children: paragraphs.length
          ? paragraphs.map(
              (p) =>
                new Paragraph({
                  children: [new TextRun({ text: p })],
                  spacing: { after: 220 },
                })
            )
          : [new Paragraph(" ")],
      },
    ],
  });
  return Packer.toBuffer(doc);
}

async function translateLines(lines, providerConfig) {
  const cache = new Map();
  const output = [];

  for (const line of lines) {
    const key = line.trim();
    if (!key) {
      output.push("");
      continue;
    }
    if (cache.has(key)) {
      output.push(cache.get(key));
      continue;
    }

    try {
      const translated = (
        await translateTextByProvider({
          text: key,
          from: "te",
          to: "en",
          provider: providerConfig.provider,
          googleApiKey: providerConfig.googleApiKey,
        })
      ).trim();
      cache.set(key, translated);
      output.push(translated);
    } catch {
      cache.set(key, key);
      output.push(key);
    }
    await new Promise((resolve) => setTimeout(resolve, 80));
  }

  return output;
}

async function buildLayoutPreservedPdfFromSource(sourcePdfBuffer, providerConfig) {
  const parser = new PDFParse({ data: sourcePdfBuffer });
  const screenshots = await parser.getScreenshot({
    scale: 2,
    imageDataUrl: false,
    imageBuffer: true,
  });
  await parser.destroy();

  const sourcePdf = await PDFDocument.load(sourcePdfBuffer);
  const outputPdf = await PDFDocument.create();
  const textFont = await outputPdf.embedFont(StandardFonts.Helvetica);
  const worker = await createNodeOcrWorker();

  try {
    const pages = sourcePdf.getPages();
    for (let i = 0; i < pages.length; i += 1) {
      const sourcePage = pages[i];
      const width = sourcePage.getWidth();
      const height = sourcePage.getHeight();
      const page = outputPdf.addPage([width, height]);

      const imageBuffer = screenshots?.pages?.[i]?.data;
      if (!imageBuffer) continue;

      const bgImage = await outputPdf.embedPng(imageBuffer);
      page.drawImage(bgImage, { x: 0, y: 0, width, height });

      const ocr = await worker.recognize(imageBuffer);
      const lines = (ocr?.data?.lines || [])
        .map((line) => ({
          text: (line.text || "").trim(),
          conf: Number(line.confidence || line.conf || 0),
          bbox: line.bbox,
        }))
        .filter((line) => line.text && line.bbox && line.conf >= 28);

      if (lines.length === 0) continue;

      const translatedLines = await translateLines(
        lines.map((line) => line.text),
        providerConfig
      );
      const scaleX = width / bgImage.width;
      const scaleY = height / bgImage.height;

      for (let idx = 0; idx < lines.length; idx += 1) {
        const line = lines[idx];
        const translated = translatedLines[idx] || line.text;
        const { x0, y0, x1, y1 } = line.bbox;

        const boxX = x0 * scaleX;
        const boxY = height - y1 * scaleY;
        const boxW = Math.max(8, (x1 - x0) * scaleX);
        const boxH = Math.max(10, (y1 - y0) * scaleY);

        page.drawRectangle({
          x: boxX - 0.8,
          y: boxY - 0.8,
          width: boxW + 1.6,
          height: boxH + 1.6,
          color: rgb(1, 1, 1),
          opacity: 0.94,
        });

        const size = Math.max(7.5, Math.min(11.5, boxH * 0.72));
        const wrapped = wrapTextToWidth(translated, textFont, size, boxW - 2, 2);
        const lineStep = size + 1;
        let textY = boxY + boxH - size;

        for (const row of wrapped) {
          if (textY < boxY) break;
          page.drawText(row, {
            x: boxX + 1,
            y: textY,
            size,
            font: textFont,
            color: rgb(0.08, 0.08, 0.08),
          });
          textY -= lineStep;
        }
      }
    }
  } finally {
    await worker.terminate();
  }

  return Buffer.from(await outputPdf.save());
}

async function buildFallbackPdfFromText(translatedText, sourceFileBuffer, sourceFileName) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const paragraphs = splitParagraphs(translatedText);

  let pageSizes = [{ width: 595.28, height: 841.89 }];
  if (sourceFileName.endsWith(".pdf") && sourceFileBuffer) {
    try {
      const sourcePdf = await PDFDocument.load(sourceFileBuffer);
      pageSizes = sourcePdf.getPages().map((p) => ({
        width: p.getWidth(),
        height: p.getHeight(),
      }));
      if (pageSizes.length === 0) pageSizes = [{ width: 595.28, height: 841.89 }];
    } catch {
      pageSizes = [{ width: 595.28, height: 841.89 }];
    }
  }

  const margin = 48;
  const fontSize = 11;
  const lineHeight = 15;
  let pageIndex = 0;
  let page = pdf.addPage([pageSizes[0].width, pageSizes[0].height]);
  let y = page.getHeight() - margin;

  for (const paragraph of paragraphs) {
    const maxWidth = page.getWidth() - margin * 2;
    const approxCharWidth = fontSize * 0.52;
    const maxCharsPerLine = Math.max(20, Math.floor(maxWidth / approxCharWidth));
    const lines = wrapParagraphByChars(paragraph, maxCharsPerLine);

    for (const line of lines) {
      if (y < margin + lineHeight) {
        pageIndex += 1;
        const nextSize = pageSizes[Math.min(pageIndex, pageSizes.length - 1)];
        page = pdf.addPage([nextSize.width, nextSize.height]);
        y = page.getHeight() - margin;
      }
      page.drawText(line, {
        x: margin,
        y,
        size: fontSize,
        font,
        color: rgb(0.1, 0.1, 0.1),
      });
      y -= lineHeight;
    }
    y -= 8;
  }

  return Buffer.from(await pdf.save());
}

async function buildPdf(translatedText, sourceFileBuffer, sourceFileName, providerConfig) {
  if (sourceFileName.endsWith(".pdf") && sourceFileBuffer) {
    try {
      return await buildLayoutPreservedPdfFromSource(sourceFileBuffer, providerConfig);
    } catch (err) {
      console.warn("Layout-preserved PDF export failed, using fallback:", err.message);
    }
  }
  return buildFallbackPdfFromText(translatedText, sourceFileBuffer, sourceFileName);
}

export async function POST(request) {
  try {
    const formData = await request.formData();
    const file = formData.get("file");
    const translatedText = String(formData.get("translatedText") || "").trim();
    const format = String(formData.get("format") || "").toLowerCase();
    const provider = String(formData.get("provider") || "free");
    const googleApiKey = String(formData.get("googleApiKey") || "");

    if (!translatedText) {
      return NextResponse.json({ error: "Missing translatedText." }, { status: 400 });
    }
    if (!["docx", "pdf"].includes(format)) {
      return NextResponse.json({ error: "format must be docx or pdf." }, { status: 400 });
    }
    if (!["free", "google_v2"].includes(provider)) {
      return NextResponse.json({ error: "provider must be free or google_v2." }, { status: 400 });
    }
    if (provider === "google_v2" && !googleApiKey) {
      return NextResponse.json(
        { error: "googleApiKey is required when provider is google_v2." },
        { status: 400 }
      );
    }

    const fileName = file?.name ? String(file.name).toLowerCase() : "translated-document";
    const sourceFileBuffer = file ? Buffer.from(await file.arrayBuffer()) : null;
    const providerConfig = { provider, googleApiKey };

    if (format === "docx") {
      const docxBuffer = await buildDocx(translatedText);
      return new NextResponse(docxBuffer, {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "Content-Disposition": `attachment; filename="translated_${fileName.replace(/\.[^/.]+$/, "")}.docx"`,
        },
      });
    }

    const pdfBuffer = await buildPdf(
      translatedText,
      sourceFileBuffer,
      fileName,
      providerConfig
    );
    return new NextResponse(pdfBuffer, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="translated_${fileName.replace(/\.[^/.]+$/, "")}.pdf"`,
      },
    });
  } catch (err) {
    console.error("Export route error:", err);
    return NextResponse.json(
      { error: `Failed to export document: ${err.message}` },
      { status: 500 }
    );
  }
}
