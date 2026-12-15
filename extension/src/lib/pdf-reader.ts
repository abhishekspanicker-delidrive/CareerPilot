import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfTextItem {
  str: string;
  transform: number[];
}

/**
 * Extract readable, line-preserved text from a PDF File inside the extension (MV3-safe).
 */
export async function extractTextFromPdfFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const doc = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
  const pageTexts: string[] = [];

  for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
    const page = await doc.getPage(pageNum);
    const content = await page.getTextContent();
    const lines: Array<{ y: number; chunks: Array<{ x: number; text: string }> }> = [];

    for (const rawItem of content.items) {
      const item = rawItem as PdfTextItem;
      if (!item.str || !item.str.trim()) continue;
      const x = item.transform[4] ?? 0;
      const y = item.transform[5] ?? 0;

      // Group items sharing roughly the same vertical baseline (within 3pt)
      const existingLine = lines.find((line) => Math.abs(line.y - y) <= 3);
      if (existingLine) {
        existingLine.chunks.push({ x, text: item.str });
      } else {
        lines.push({ y, chunks: [{ x, text: item.str }] });
      }
    }

    lines.sort((a, b) => b.y - a.y);
    const formattedLines = lines.map((line) =>
      line.chunks
        .sort((a, b) => a.x - b.x)
        .map((c) => c.text.trim())
        .join(' '),
    );
    pageTexts.push(formattedLines.join('\n'));
  }

  return pageTexts.join('\n\n').trim();
}

export async function readResumeFileText(file: File): Promise<string> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
    return extractTextFromPdfFile(file);
  }
  return (await file.text()).trim();
}
