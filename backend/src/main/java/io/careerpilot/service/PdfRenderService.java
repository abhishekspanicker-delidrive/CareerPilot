package io.careerpilot.service;

import com.openhtmltopdf.pdfboxout.PdfRendererBuilder;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.pdfbox.text.TextPosition;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.List;

/**
 * Headless HTML-to-PDF renderer using OpenHTMLToPDF + Apache PDFBox,
 * measuring exact page count, overflow status, and 1-page vertical page fill %
 * matching career-ops (modes/pdf.md Step 21).
 */
@Service
public class PdfRenderService {

    public record PdfRenderResult(
            byte[] pdfBytes,
            int pageCount,
            int maxPages,
            int pageFillPercent,
            boolean overflows,
            String budgetStatus,
            String budgetWarning
    ) {}

    public PdfRenderResult renderAndMeasure(String xhtml, String pageFormat, int maxPagesRequested) {
        int maxPages = maxPagesRequested >= 1 && maxPagesRequested <= 5 ? maxPagesRequested : 1;
        boolean isA4 = "a4".equalsIgnoreCase(pageFormat);
        // Page top/bottom margins: Letter 0.42in (~30.2pt) each; A4 11mm (~31.2pt) each
        float verticalMarginPt = isA4 ? 31.2f : 30.2f;

        byte[] pdfBytes = renderXhtmlToPdfBytes(xhtml);
        return measurePdfBytes(pdfBytes, maxPages, verticalMarginPt);
    }

    private byte[] renderXhtmlToPdfBytes(String xhtml) {
        try (ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            PdfRendererBuilder builder = new PdfRendererBuilder();
            builder.useFastMode();
            builder.withHtmlContent(xhtml, null);
            builder.toStream(out);
            builder.run();
            return out.toByteArray();
        } catch (Exception ex) {
            throw new IllegalStateException("Headless PDF rendering failed: " + ex.getMessage(), ex);
        }
    }

    PdfRenderResult measurePdfBytes(byte[] pdfBytes, int maxPages, float verticalMarginPt) {
        try (PDDocument doc = Loader.loadPDF(pdfBytes)) {
            int pageCount = doc.getNumberOfPages();
            boolean overflows = pageCount > maxPages;
            int fillPercent = computePageOneFillPercent(doc, verticalMarginPt);

            String status;
            String warning = null;
            if (overflows) {
                status = "overflow";
                warning = "CV renders to " + pageCount + " page(s), exceeding your " + maxPages
                        + "-page budget. Trim lower-priority bullets or increase max pages to " + pageCount + ".";
            } else if (pageCount == 1 && fillPercent < 90) {
                status = "underfilled";
                warning = "1-page fill is " + fillPercent + "% (under career-ops's 90% threshold) — consider keeping another verified bullet or project.";
            } else {
                status = "ok";
            }

            return new PdfRenderResult(
                    pdfBytes,
                    pageCount,
                    maxPages,
                    fillPercent,
                    overflows,
                    status,
                    warning
            );
        } catch (IOException ex) {
            throw new IllegalStateException("Failed to measure rendered PDF: " + ex.getMessage(), ex);
        }
    }

    private int computePageOneFillPercent(PDDocument doc, float verticalMarginPt) throws IOException {
        if (doc.getNumberOfPages() == 0) return 0;
        PDPage firstPage = doc.getPage(0);
        float pageHeightPt = firstPage.getMediaBox().getHeight();
        float printableHeightPt = Math.max(100f, pageHeightPt - (2f * verticalMarginPt));

        final float[] bounds = {Float.MAX_VALUE, 0f}; // [minY, maxY]
        PDFTextStripper stripper = new PDFTextStripper() {
            @Override
            protected void writeString(String text, List<TextPosition> textPositions) throws IOException {
                if (textPositions != null) {
                    for (TextPosition pos : textPositions) {
                        float y = pos.getYDirAdj();
                        if (y < bounds[0]) bounds[0] = y;
                        if (y > bounds[1]) bounds[1] = y;
                    }
                }
                super.writeString(text, textPositions);
            }
        };
        stripper.setStartPage(1);
        stripper.setEndPage(1);
        stripper.getText(doc);

        if (bounds[1] <= 0f) return 0;
        float usedHeight = Math.max(0f, bounds[1] - verticalMarginPt);
        int pct = (int) Math.round((usedHeight / printableHeightPt) * 100.0);
        return Math.min(100, Math.max(0, pct));
    }
}
