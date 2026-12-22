package com.convertigo.pdf;

import com.openhtmltopdf.extend.FSStream;
import com.openhtmltopdf.extend.FSStreamFactory;
import com.openhtmltopdf.extend.FSUriResolver;
import com.openhtmltopdf.outputdevice.helper.BaseRendererBuilder;
import com.openhtmltopdf.pdfboxout.PDFontSupplier;
import com.openhtmltopdf.pdfboxout.PdfRendererBuilder;
import org.apache.fontbox.ttf.TTFParser;
import org.apache.fontbox.ttf.TrueTypeFont;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.io.RandomAccessReadBufferedFile;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.font.PDType0Font;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Single-entry Java 8 engine for OpenHTMLtoPDF 1.1.x + PDFBox 3 + JSVG vector SVG rendering.
 * Keeps PdfRendererBuilder, SVGDrawer, FSUriResolver and FSStreamFactory inside the same
 * Convertigo project classloader, eliminating Rhino/OSGi classloader mismatches.
 * Disables OpenType GSUB ligatures (e.g. Carlito ti/tt) so extracted/searchable PDF text
 * remains 100% faithful.
 */
public final class PdfRenderEngine {
    private static final Pattern SAFE_DATA_IMAGE = Pattern.compile(
            "^data:image/(png|jpeg|jpg|gif|webp|svg\\+xml);base64,[A-Za-z0-9+/=\\s]+$",
            Pattern.CASE_INSENSITIVE
    );

    private static final Map<String, String[]> FONT_ALIASES = new HashMap<String, String[]>();
    static {
        FONT_ALIASES.put("Carlito", new String[]{"Calibri"});
        FONT_ALIASES.put("Liberation Sans", new String[]{"Arial", "Helvetica"});
        FONT_ALIASES.put("Liberation Serif", new String[]{"Times New Roman", "Georgia"});
    }

    public static final class PdfResult {
        public final byte[] pdfBytes;
        public final int pageCount;

        public PdfResult(byte[] pdfBytes, int pageCount) {
            this.pdfBytes = pdfBytes;
            this.pageCount = pageCount;
        }
    }

    private PdfRenderEngine() {
    }

    public static PdfResult renderPdf(String xhtmlDocument, String fontsDirPath) throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        PDDocument targetDoc = new PDDocument();
        List<TrueTypeFont> openedFonts = new ArrayList<TrueTypeFont>();

        try {
            PdfRendererBuilder builder = new PdfRendererBuilder();
            builder.useFastMode();
            builder.usePDDocument(targetDoc);

            // SSRF protection: allow ONLY safe data:image/* URIs
            builder.useUriResolver(new FSUriResolver() {
                @Override
                public String resolveURI(String baseUri, String uri) {
                    if (uri == null) {
                        return null;
                    }
                    String trimmed = uri.trim();
                    if (SAFE_DATA_IMAGE.matcher(trimmed).matches()) {
                        return trimmed;
                    }
                    return null;
                }
            });

            // Defense-in-depth: block all outbound network and local file streams
            FSStreamFactory blockedFactory = new FSStreamFactory() {
                @Override
                public FSStream getUrl(String url) {
                    return null;
                }
            };
            Set<String> blockedProtocols = new HashSet<String>(Arrays.asList("http", "https", "file", "ftp", "jar"));
            builder.useProtocolsStreamImplementation(blockedFactory, blockedProtocols);

            // Pure-Java vector SVG drawer (no Batik / OSGi conflicts, no JS, no external requests)
            builder.useSVGDrawer(new JsvgOpenHtmlDrawer());

            // Register all embedded TrueType fonts with GSUB disabled for clean text extraction
            registerEmbeddedFonts(builder, targetDoc, fontsDirPath, openedFonts);

            builder.withHtmlContent(xhtmlDocument, "about:blank");
            builder.toStream(baos);
            builder.run();
        } finally {
            for (TrueTypeFont ttf : openedFonts) {
                try {
                    ttf.close();
                } catch (Exception ignored) {
                }
            }
            try {
                targetDoc.close();
            } catch (Exception ignored) {
            }
        }

        byte[] pdfBytes = baos.toByteArray();
        int pageCount;
        PDDocument pdDoc = Loader.loadPDF(pdfBytes);
        try {
            pageCount = pdDoc.getNumberOfPages();
        } finally {
            pdDoc.close();
        }

        return new PdfResult(pdfBytes, pageCount);
    }

    private static void registerEmbeddedFonts(PdfRendererBuilder builder, PDDocument targetDoc,
                                              String fontsDirPath, List<TrueTypeFont> openedFonts) {
        if (fontsDirPath == null || fontsDirPath.trim().isEmpty()) {
            return;
        }
        File fontsDir = new File(fontsDirPath);
        if (!fontsDir.exists() || !fontsDir.isDirectory()) {
            return;
        }
        File[] files = fontsDir.listFiles();
        if (files == null) {
            return;
        }
        Arrays.sort(files);
        for (File f : files) {
            if (!f.isFile()) {
                continue;
            }
            String name = f.getName();
            String lower = name.toLowerCase(Locale.ROOT);
            if (!lower.endsWith(".ttf") && !lower.endsWith(".otf")) {
                continue;
            }
            String base = name.substring(0, name.lastIndexOf('.'));
            int weight = 400;
            BaseRendererBuilder.FontStyle style = BaseRendererBuilder.FontStyle.NORMAL;
            String rawFamily = base;
            int dashIdx = base.lastIndexOf('-');
            if (dashIdx > 0) {
                rawFamily = base.substring(0, dashIdx);
                String variant = base.substring(dashIdx + 1).toLowerCase(Locale.ROOT);
                if (variant.contains("bold")) {
                    weight = 700;
                }
                if (variant.contains("italic") || variant.contains("oblique")) {
                    style = BaseRendererBuilder.FontStyle.ITALIC;
                }
            }
            String family = rawFamily.replaceAll("([a-z])([A-Z])", "$1 $2").trim();

            try {
                TTFParser parser = new TTFParser(true);
                TrueTypeFont ttf = parser.parse(new RandomAccessReadBufferedFile(f));
                ttf.setEnableGsub(false);
                openedFonts.add(ttf);
                PDFont pdFont = PDType0Font.load(targetDoc, ttf, true);
                PDFontSupplier supplier = new PDFontSupplier(pdFont);
                builder.useFont(supplier, family, weight, style, true);
                if (!rawFamily.equals(family)) {
                    builder.useFont(supplier, rawFamily, weight, style, true);
                }
                String[] aliases = FONT_ALIASES.get(family);
                if (aliases != null) {
                    for (String alias : aliases) {
                        builder.useFont(supplier, alias, weight, style, true);
                    }
                }
            } catch (Exception fallbackErr) {
                builder.useFont(f, family, weight, style, true);
            }
        }
    }
}
