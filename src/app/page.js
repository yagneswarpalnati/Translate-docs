"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const MAX_FILE_SIZE_MB = 100;
const HISTORY_KEY = "telugu-translator-history-v1";
const GOOGLE_API_KEY_STORAGE = "telugu-translator-google-api-key";
const TRANSLATION_PROVIDER_STORAGE = "telugu-translator-provider";
const SUPPORTED_EXTENSIONS = [".txt", ".docx", ".pdf", ".html", ".htm", ".md", ".png", ".jpg", ".jpeg", ".tiff", ".tif"];
const STEPS = [
  { id: "upload", label: "Upload" },
  { id: "progress", label: "Progress" },
  { id: "preview", label: "Result Preview" },
  { id: "report", label: "Quality Report" },
  { id: "history", label: "History" },
];

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** exp).toFixed(exp === 0 ? 0 : 1)} ${units[exp]}`;
}

function toBase64Utf8(value) {
  const encoded = encodeURIComponent(value).replace(
    /%([0-9A-F]{2})/g,
    (_, p1) => String.fromCharCode(Number.parseInt(p1, 16))
  );
  return btoa(encoded);
}

function fromBase64Utf8(value) {
  const bin = atob(value);
  const encoded = Array.from(bin)
    .map((c) => `%${`00${c.charCodeAt(0).toString(16)}`.slice(-2)}`)
    .join("");
  return decodeURIComponent(encoded);
}

function confidenceLevel(score) {
  if (score >= 0.98) return "high";
  if (score >= 0.94) return "medium";
  return "low";
}

export default function Home() {
  const fileInputRef = useRef(null);
  const [stage, setStage] = useState("upload");
  const [dragOver, setDragOver] = useState(false);
  const [file, setFile] = useState(null);
  const [teluguText, setTeluguText] = useState("");
  const [englishText, setEnglishText] = useState("");
  const [qualityReport, setQualityReport] = useState(null);
  const [segmentTrace, setSegmentTrace] = useState([]);
  const [translationStatus, setTranslationStatus] = useState(null);
  const [history, setHistory] = useState([]);
  const [progress, setProgress] = useState(0);
  const [progressStatus, setProgressStatus] = useState("Waiting for file upload.");
  const [isTranslating, setIsTranslating] = useState(false);
  const [toast, setToast] = useState(null);
  const [highlightedParagraph, setHighlightedParagraph] = useState(-1);
  const [isExporting, setIsExporting] = useState(false);
  const [provider, setProvider] = useState("free");
  const [googleApiKey, setGoogleApiKey] = useState("");
  const [googleKeyStatus, setGoogleKeyStatus] = useState("idle");

  useEffect(() => {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setHistory(parsed);
      }
      const savedProvider = localStorage.getItem(TRANSLATION_PROVIDER_STORAGE);
      if (savedProvider === "google_v2" || savedProvider === "free") {
        setProvider(savedProvider);
      }
      const savedKey = localStorage.getItem(GOOGLE_API_KEY_STORAGE);
      if (savedKey) setGoogleApiKey(savedKey);
    } catch {
      localStorage.removeItem(HISTORY_KEY);
      localStorage.removeItem(GOOGLE_API_KEY_STORAGE);
      localStorage.removeItem(TRANSLATION_PROVIDER_STORAGE);
    }
  }, []);

  useEffect(() => {
    localStorage.setItem(TRANSLATION_PROVIDER_STORAGE, provider);
  }, [provider]);

  useEffect(() => {
    if (googleApiKey) {
      localStorage.setItem(GOOGLE_API_KEY_STORAGE, googleApiKey);
    } else {
      localStorage.removeItem(GOOGLE_API_KEY_STORAGE);
    }
  }, [googleApiKey]);

  const saveHistory = useCallback((entry) => {
    setHistory((current) => {
      const next = [entry, ...current].slice(0, 20);
      localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const showToast = useCallback((message, type = "info") => {
    setToast({ message, type });
    window.setTimeout(() => setToast(null), 3800);
  }, []);

  const validateFile = useCallback(
    (candidate) => {
      const lowerName = candidate.name.toLowerCase();
      const hasSupportedExt = SUPPORTED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
      if (!hasSupportedExt) {
        showToast("Unsupported file format. Use txt, docx, pdf, html, md, png, jpg, or tiff.", "error");
        return false;
      }
      if (candidate.size > MAX_FILE_SIZE_MB * 1024 * 1024) {
        showToast(`File is too large. Maximum ${MAX_FILE_SIZE_MB} MB.`, "error");
        return false;
      }
      return true;
    },
    [showToast]
  );

  const handleFileSelect = useCallback(
    (candidate) => {
      if (!candidate || !validateFile(candidate)) return;
      setFile(candidate);
      setStage("upload");
      setProgress(0);
      setProgressStatus("Ready to translate.");
    },
    [validateFile]
  );

  const onDrop = useCallback(
    (event) => {
      event.preventDefault();
      setDragOver(false);
      if (event.dataTransfer.files[0]) {
        handleFileSelect(event.dataTransfer.files[0]);
      }
    },
    [handleFileSelect]
  );

  const clearSession = useCallback(() => {
    setStage("upload");
    setFile(null);
    setTeluguText("");
    setEnglishText("");
    setQualityReport(null);
    setSegmentTrace([]);
    setTranslationStatus(null);
    setProgress(0);
    setProgressStatus("Waiting for file upload.");
  }, []);

  const sourceParagraphs = useMemo(
    () => teluguText.split(/\n\s*\n/).filter((p) => p.trim()),
    [teluguText]
  );
  const targetParagraphs = useMemo(
    () => englishText.split(/\n\s*\n/).filter((p) => p.trim()),
    [englishText]
  );

  const extractPdfWithClientOcr = useCallback(async (pdfFile) => {
    setProgressStatus("Scanned PDF detected. Running OCR in browser...");
    const [Tesseract, pdfjsModule] = await Promise.all([
      import("tesseract.js"),
      import("pdfjs-dist/build/pdf"),
    ]);
    const pdfjs = pdfjsModule.default ?? pdfjsModule;
    const worker = await Tesseract.createWorker("tel+eng");
    const arrayBuffer = await pdfFile.arrayBuffer();
    const loadingTask = pdfjs.getDocument({
      data: arrayBuffer,
      disableWorker: true,
    });
    const pdf = await loadingTask.promise;
    const pageTexts = [];

    try {
      for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
        setProgressStatus(`OCR on page ${pageNum} of ${pdf.numPages}...`);
        const page = await pdf.getPage(pageNum);
        const viewport = page.getViewport({ scale: 2 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext("2d");
        if (!context) {
          throw new Error("Failed to prepare PDF canvas for OCR.");
        }
        await page.render({ canvasContext: context, viewport }).promise;
        const blob = await new Promise((resolve) =>
          canvas.toBlob(resolve, "image/png")
        );
        if (!blob) {
          throw new Error("Failed to render PDF page for OCR.");
        }
        const { data } = await worker.recognize(blob);
        pageTexts.push((data?.text || "").trim());
        const ocrProgress = 10 + Math.round((pageNum / pdf.numPages) * 35);
        setProgress(ocrProgress);
      }
    } finally {
      await worker.terminate();
      await loadingTask.destroy();
    }

    const combined = pageTexts.filter(Boolean).join("\n\n").trim();
    if (!combined) {
      throw new Error("OCR could not extract text from this PDF.");
    }
    return combined;
  }, []);

  const extractText = useCallback(async (sourceFile) => {
    const lowerName = sourceFile.name.toLowerCase();
    if (
      lowerName.endsWith(".png") ||
      lowerName.endsWith(".jpg") ||
      lowerName.endsWith(".jpeg") ||
      lowerName.endsWith(".tif") ||
      lowerName.endsWith(".tiff")
    ) {
      setProgressStatus("Running OCR for scanned image...");
      const Tesseract = await import("tesseract.js");
      const worker = await Tesseract.createWorker("tel");
      try {
        const { data } = await worker.recognize(sourceFile);
        return data.text.trim();
      } finally {
        await worker.terminate();
      }
    }

    setProgressStatus("Extracting text from document...");
    const formData = new FormData();
    formData.append("file", sourceFile);
    const extractRes = await fetch("/api/extract-text", { method: "POST", body: formData });
    const data = await extractRes.json();
    if (!extractRes.ok) {
      if (
        lowerName.endsWith(".pdf") &&
        (data.code === "SCANNED_PDF_CLIENT_OCR_REQUIRED" ||
          data.code === "PDF_CLIENT_OCR_REQUIRED" ||
          data.code === "FONT_ENCODED_PDF_CLIENT_OCR_REQUIRED")
      ) {
        return extractPdfWithClientOcr(sourceFile);
      }
      throw new Error(data.error || "Text extraction failed.");
    }
    return data.text;
  }, [extractPdfWithClientOcr]);

  const translateDocument = useCallback(async () => {
    if (!file || isTranslating) return;
    if (provider === "google_v2" && !googleApiKey.trim()) {
      showToast("Google API key is required for Google provider.", "error");
      return;
    }
    setStage("progress");
    setIsTranslating(true);
    setProgress(5);

    try {
      const extractedText = await extractText(file);
      if (!extractedText || !extractedText.trim()) {
        throw new Error("No text was extracted from the file.");
      }

      setTeluguText(extractedText);
      setProgress(45);
      setProgressStatus("Translating Telugu to English...");

      const payload = {
        document_id: `${Date.now()}-${file.name.replace(/[^a-z0-9.-]/gi, "_")}`,
        content_base64: toBase64Utf8(extractedText),
        source_lang: "te",
        target_lang: "en",
        file_type: file.name.split(".").pop()?.toLowerCase() || "txt",
        strict_mode: true,
        provider,
        google_api_key: provider === "google_v2" ? googleApiKey.trim() : undefined,
      };

      const response = await fetch("/v1/translate/document", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Translation failed.");
      }

      const translated = fromBase64Utf8(data.translated_content_base64 || "");
      setEnglishText(translated);
      setQualityReport(data.quality_report || null);
      setSegmentTrace(Array.isArray(data.segment_trace) ? data.segment_trace : []);
      setTranslationStatus(data.status || "completed");
      setProgress(100);
      setProgressStatus("Translation completed.");
      setStage("preview");

      saveHistory({
        id: crypto.randomUUID(),
        fileName: file.name,
        time: new Date().toISOString(),
        status: data.status || "completed",
        semanticSimilarity: data.quality_report?.semantic_similarity_score ?? null,
        sourceCharacters: extractedText.length,
        translatedWords: translated.split(/\s+/).filter(Boolean).length,
        englishPreview: translated.slice(0, 240),
      });

      if (data.status === "needs_review") {
        showToast("Translation completed with warnings. Review the quality report.", "warning");
      } else {
        showToast("Translation completed successfully.", "success");
      }
    } catch (error) {
      showToast(error.message || "Translation failed.", "error");
      setStage("upload");
    } finally {
      setIsTranslating(false);
    }
  }, [extractText, file, googleApiKey, isTranslating, provider, saveHistory, showToast]);

  const downloadEnglishText = useCallback(() => {
    if (!englishText) return;
    const blob = new Blob([englishText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `english_${file?.name || "translation"}.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  }, [englishText, file]);

  const exportDocument = useCallback(
    async (format) => {
      if (!englishText) return;
      setIsExporting(true);
      try {
        const formData = new FormData();
        if (file) {
          formData.append("file", file);
        }
        formData.append("translatedText", englishText);
        formData.append("format", format);
        formData.append("provider", provider);
        if (provider === "google_v2") {
          formData.append("googleApiKey", googleApiKey.trim());
        }

        const response = await fetch("/api/export-document", {
          method: "POST",
          body: formData,
        });
        if (!response.ok) {
          const errorData = await response.json();
          throw new Error(errorData.error || "Export failed.");
        }

        const blob = await response.blob();
        const extension = format === "docx" ? "docx" : "pdf";
        const baseName = file?.name?.replace(/\.[^/.]+$/, "") || "translated_document";
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `${baseName}_english.${extension}`;
        anchor.click();
        URL.revokeObjectURL(url);
        showToast(`${extension.toUpperCase()} downloaded.`, "success");
      } catch (error) {
        showToast(error.message || "Export failed.", "error");
      } finally {
        setIsExporting(false);
      }
    },
    [englishText, file, googleApiKey, provider, showToast]
  );

  const validateGoogleKey = useCallback(async () => {
    if (!googleApiKey.trim()) {
      showToast("Enter Google API key first.", "error");
      return;
    }
    setGoogleKeyStatus("checking");
    try {
      const res = await fetch("/api/google/validate-key", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: googleApiKey.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.valid) {
        throw new Error(data.error || "Google API key validation failed.");
      }
      setGoogleKeyStatus("valid");
      showToast("Google API key validated.", "success");
    } catch (err) {
      setGoogleKeyStatus("invalid");
      showToast(err.message || "Google key validation failed.", "error");
    }
  }, [googleApiKey, showToast]);

  const copyEnglishText = useCallback(async () => {
    if (!englishText) return;
    await navigator.clipboard.writeText(englishText);
    showToast("English translation copied.", "success");
  }, [englishText, showToast]);

  const progressStepIndex = STEPS.findIndex((step) => step.id === stage);
  const reportLevel = confidenceLevel(qualityReport?.semantic_similarity_score || 0);
  const isPdfSource = file?.name?.toLowerCase().endsWith(".pdf");

  return (
    <main className="app-shell">
      <header className="hero">
        <p className="eyebrow">Telugu to English Translation Platform</p>
        <h1>Document redesign with strict meaning preservation</h1>
        <p className="hero-copy">
          Upload Telugu files, process OCR for scans, translate with segment trace, and review quality gates before export.
        </p>
      </header>

      <section className="steps" aria-label="Workflow progress">
        {STEPS.map((step, index) => (
          <div key={step.id} className={`step ${index <= progressStepIndex ? "active" : ""}`}>
            <span className="step-index">{index + 1}</span>
            <span className="step-label">{step.label}</span>
          </div>
        ))}
      </section>

      <section className="panel upload-panel">
        <div
          className={`dropzone ${dragOver ? "drag-over" : ""}`}
          onDrop={onDrop}
          onDragOver={(event) => {
            event.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          role="button"
          tabIndex={0}
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          aria-label="Upload document"
        >
          <h2>Upload</h2>
          <p>Drag and drop or click to browse.</p>
          <p className="fine-print">Accepted: txt, docx, pdf, html, md, png, jpg, tiff (max 100 MB).</p>
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.docx,.pdf,.html,.htm,.md,.png,.jpg,.jpeg,.tif,.tiff"
            onChange={(event) => handleFileSelect(event.target.files?.[0])}
            hidden
          />
        </div>
        <div className="upload-meta">
          <div className="file-card">
            <p className="file-name">Provider</p>
            <div className="provider-row">
              <button
                className={`ghost ${provider === "free" ? "selected" : ""}`}
                type="button"
                onClick={() => setProvider("free")}
              >
                Free Mode
              </button>
              <button
                className={`ghost ${provider === "google_v2" ? "selected" : ""}`}
                type="button"
                onClick={() => setProvider("google_v2")}
              >
                Google (Client Billed)
              </button>
            </div>
            {provider === "google_v2" && (
              <>
                <input
                  className="input-field"
                  type="password"
                  placeholder="Google Cloud Translation API key"
                  value={googleApiKey}
                  onChange={(event) => {
                    setGoogleApiKey(event.target.value);
                    setGoogleKeyStatus("idle");
                  }}
                />
                <div className="provider-row">
                  <button className="ghost" type="button" onClick={validateGoogleKey}>
                    {googleKeyStatus === "checking" ? "Checking..." : "Validate Key"}
                  </button>
                  <a
                    className="ghost link-btn"
                    href="https://console.cloud.google.com/billing"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Google Billing
                  </a>
                </div>
              </>
            )}
          </div>
          {file ? (
            <div className="file-card">
              <p className="file-name">{file.name}</p>
              <p className="file-size">{formatBytes(file.size)}</p>
              <button className="ghost" type="button" onClick={clearSession}>
                Remove file
              </button>
            </div>
          ) : (
            <p className="empty-state">No file selected.</p>
          )}
          <button className="primary" type="button" disabled={!file || isTranslating} onClick={translateDocument}>
            {isTranslating ? "Translating..." : "Start Translation"}
          </button>
        </div>
      </section>

      <section className="panel progress-panel">
        <div className="progress-row">
          <strong>Progress</strong>
          <span>{Math.round(progress)}%</span>
        </div>
        <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
          <div className="progress-fill" style={{ width: `${progress}%` }} />
        </div>
        <p className="progress-status">{progressStatus}</p>
      </section>

      {englishText && (
        <>
          <section className="panel preview-panel">
            <div className="panel-head">
              <h2>Result Preview</h2>
              <div className="actions">
                <button type="button" className="ghost" onClick={copyEnglishText}>
                  Copy
                </button>
                {isPdfSource ? (
                  <button
                    type="button"
                    className="primary"
                    onClick={() => exportDocument("pdf")}
                    disabled={isExporting}
                  >
                    Download PDF
                  </button>
                ) : (
                  <button type="button" className="primary" onClick={downloadEnglishText}>
                    Download TXT
                  </button>
                )}
                <button
                  type="button"
                  className="ghost"
                  onClick={() => exportDocument("docx")}
                  disabled={isExporting}
                >
                  DOCX
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => exportDocument("pdf")}
                  disabled={isExporting}
                >
                  Export PDF
                </button>
                <button type="button" className="ghost" onClick={() => setStage("report")}>
                  View Quality Report
                </button>
              </div>
            </div>
            {translationStatus === "needs_review" && (
              <p className="warning-inline">Quality gate warning detected. Review report before final use.</p>
            )}
            <div className="comparison-grid">
              <article className="doc-column">
                <h3>Telugu source</h3>
                <div className="doc-content telugu">
                  {sourceParagraphs.map((paragraph, index) => (
                    <p
                      key={`source-${index}`}
                      className={highlightedParagraph === index ? "highlighted" : ""}
                      onMouseEnter={() => setHighlightedParagraph(index)}
                      onMouseLeave={() => setHighlightedParagraph(-1)}
                    >
                      {paragraph}
                    </p>
                  ))}
                </div>
              </article>
              <article className="doc-column">
                <h3>English translation</h3>
                <div className="doc-content english">
                  {targetParagraphs.map((paragraph, index) => (
                    <p
                      key={`target-${index}`}
                      className={highlightedParagraph === index ? "highlighted" : ""}
                      onMouseEnter={() => setHighlightedParagraph(index)}
                      onMouseLeave={() => setHighlightedParagraph(-1)}
                    >
                      {paragraph}
                    </p>
                  ))}
                </div>
              </article>
            </div>
          </section>

          <section className="panel report-panel">
            <div className="panel-head">
              <h2>Quality Report</h2>
              <span className={`pill ${reportLevel}`}>
                {reportLevel.toUpperCase()} CONFIDENCE
              </span>
            </div>
            {qualityReport ? (
              <div className="report-grid">
                <div className="metric">
                  <span>Semantic Similarity</span>
                  <strong>{qualityReport.semantic_similarity_score}</strong>
                </div>
                <div className="metric">
                  <span>Critical Errors</span>
                  <strong>{qualityReport.critical_errors}</strong>
                </div>
                <div className="metric">
                  <span>Major Errors</span>
                  <strong>{qualityReport.major_errors}</strong>
                </div>
                <div className="metric">
                  <span>Minor Errors</span>
                  <strong>{qualityReport.minor_errors}</strong>
                </div>
                <div className="metric">
                  <span>Confidence</span>
                  <strong>{qualityReport.confidence}</strong>
                </div>
                <div className="metric">
                  <span>Segment Trace</span>
                  <strong>{segmentTrace.length}</strong>
                </div>
              </div>
            ) : (
              <p className="empty-state">Quality report unavailable.</p>
            )}
          </section>
        </>
      )}

      <section className="panel history-panel">
        <div className="panel-head">
          <h2>Translation History</h2>
          {history.length > 0 && (
            <button
              type="button"
              className="ghost"
              onClick={() => {
                setHistory([]);
                localStorage.removeItem(HISTORY_KEY);
              }}
            >
              Clear
            </button>
          )}
        </div>
        {history.length === 0 ? (
          <p className="empty-state">No translations yet.</p>
        ) : (
          <div className="history-list">
            {history.map((item) => (
              <article key={item.id} className="history-item">
                <div>
                  <strong>{item.fileName}</strong>
                  <p>{new Date(item.time).toLocaleString()}</p>
                </div>
                <div>
                  <p>Status: {item.status}</p>
                  <p>Similarity: {item.semanticSimilarity ?? "n/a"}</p>
                </div>
                <div>
                  <p>Source chars: {item.sourceCharacters}</p>
                  <p>Translated words: {item.translatedWords}</p>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {toast && (
        <aside className={`toast ${toast.type}`} role="status" aria-live="polite">
          {toast.message}
        </aside>
      )}
    </main>
  );
}
