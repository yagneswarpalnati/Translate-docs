import "./globals.css";

export const metadata = {
  title: "Telugu to English Document Translator",
  description:
    "Complete Telugu document translation to English with structure preservation, quality report, and segment traceability.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body suppressHydrationWarning>
        <div className="bg-mesh" />
        {children}
      </body>
    </html>
  );
}
