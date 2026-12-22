package com.convertigo.pdf;

import com.github.weisj.jsvg.SVGDocument;
import com.github.weisj.jsvg.attributes.ViewBox;
import com.github.weisj.jsvg.geometry.size.FloatSize;
import com.github.weisj.jsvg.parser.SVGLoader;
import com.openhtmltopdf.css.sheet.FontFaceRule;
import com.openhtmltopdf.css.style.CssContext;
import com.openhtmltopdf.extend.FSSupplier;
import com.openhtmltopdf.extend.OutputDevice;
import com.openhtmltopdf.extend.OutputDeviceGraphicsDrawer;
import com.openhtmltopdf.extend.SVGDrawer;
import com.openhtmltopdf.extend.UserAgentCallback;
import com.openhtmltopdf.layout.SharedContext;
import com.openhtmltopdf.outputdevice.helper.BaseRendererBuilder;
import com.openhtmltopdf.render.Box;
import com.openhtmltopdf.render.RenderingContext;
import org.w3c.dom.Element;

import javax.xml.XMLConstants;
import javax.xml.transform.OutputKeys;
import javax.xml.transform.Transformer;
import javax.xml.transform.TransformerFactory;
import javax.xml.transform.dom.DOMSource;
import javax.xml.transform.stream.StreamResult;
import java.awt.FontFormatException;
import java.awt.Graphics2D;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * Pure-Java vector SVGDrawer for OpenHTMLtoPDF backed by JSVG + PDFBoxGraphics2D.
 * Avoids Apache Batik OSGi / xml-apis-ext classloader conflicts while remaining
 * 100% secure (no JS execution, no external network/file resource loading).
 */
public class JsvgOpenHtmlDrawer implements SVGDrawer {
    private static final double DOTS_PER_POINT = 20.0;
    private final SVGLoader loader = new SVGLoader();

    @Override
    public void importFontFaceRules(List<FontFaceRule> fontFaceRules, SharedContext sharedContext) {
        // Embedded TTF fonts are registered on PdfRendererBuilder directly.
    }

    @Override
    public void withUserAgent(UserAgentCallback userAgent) {
        // Intentionally ignored so SVG cannot fetch external network/file resources.
    }

    @Override
    public void addFontFile(File fontFile, String family, Integer weight, BaseRendererBuilder.FontStyle style)
            throws IOException, FontFormatException {
        // Optional font registration hook.
    }

    @Override
    public void addFontStream(FSSupplier<InputStream> supplier, String family, Integer weight,
                              BaseRendererBuilder.FontStyle style) throws IOException, FontFormatException {
        // Optional font registration hook.
    }

    @Override
    public SVGImage buildSVGImage(Element svgElement, Box box, CssContext c,
                                  double cssWidth, double cssHeight, double dotsPerPixel) {
        return buildInternal(svgElement, cssWidth, cssHeight, dotsPerPixel);
    }

    @Override
    public SVGImage buildStandaloneSVGImage(Element svgElement, String baseUri,
                                            double cssWidth, double cssHeight, double dotsPerPixel) {
        return buildInternal(svgElement, cssWidth, cssHeight, dotsPerPixel);
    }

    private SVGImage buildInternal(Element svgElement, double cssWidth, double cssHeight, double dotsPerPixel) {
        try {
            String xml = serializeElement(svgElement);
            ByteArrayInputStream bais = new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8));
            final SVGDocument svgDoc = loader.load(bais);
            if (svgDoc == null) {
                return null;
            }
            FloatSize size = svgDoc.size();
            double natW = (size != null && size.width > 0) ? size.width : 120.0;
            double natH = (size != null && size.height > 0) ? size.height : 36.0;
            double dpp = dotsPerPixel > 0 ? dotsPerPixel : (DOTS_PER_POINT * 4.0 / 3.0);

            double wDots = cssWidth >= 0 ? cssWidth : natW * dpp;
            double hDots = cssHeight >= 0 ? cssHeight : natH * dpp;
            if (cssWidth >= 0 && cssHeight < 0 && natW > 0) {
                hDots = wDots * (natH / natW);
            } else if (cssHeight >= 0 && cssWidth < 0 && natH > 0) {
                wDots = hDots * (natW / natH);
            }

            final int intW = Math.max(1, (int) Math.round(wDots));
            final int intH = Math.max(1, (int) Math.round(hDots));
            final float ptW = (float) Math.max(1.0, wDots / DOTS_PER_POINT);
            final float ptH = (float) Math.max(1.0, hDots / DOTS_PER_POINT);
            final float ratio = intH > 0 ? ((float) intW / (float) intH) : 1.0f;

            return new SVGImage() {
                @Override
                public int getIntrinsicWidth() {
                    return intW;
                }

                @Override
                public int getIntrinsicHeight() {
                    return intH;
                }

                @Override
                public boolean hasIntrinsicSize() {
                    return true;
                }

                @Override
                public float getIntrinsicRatio() {
                    return ratio;
                }

                @Override
                public void drawSVG(OutputDevice outputDevice, RenderingContext ctx, double x, double y) {
                    outputDevice.drawWithGraphics((float) x, (float) y, (float) intW, (float) intH,
                            new OutputDeviceGraphicsDrawer() {
                                @Override
                                public void render(Graphics2D g2d) {
                                    svgDoc.render((javax.swing.JComponent) null, g2d, new ViewBox(0f, 0f, ptW, ptH));
                                }
                            });
                }
            };
        } catch (Exception e) {
            return null;
        }
    }

    private static String serializeElement(Element el) throws Exception {
        TransformerFactory tf = TransformerFactory.newInstance();
        try {
            tf.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
        } catch (Exception ignored) {
        }
        Transformer t = tf.newTransformer();
        t.setOutputProperty(OutputKeys.OMIT_XML_DECLARATION, "yes");
        t.setOutputProperty(OutputKeys.ENCODING, "UTF-8");
        StringWriter sw = new StringWriter();
        t.transform(new DOMSource(el), new StreamResult(sw));
        String xml = sw.toString();
        if (!xml.contains("xmlns=")) {
            xml = xml.replaceFirst("<svg\\b", "<svg xmlns=\"http://www.w3.org/2000/svg\"");
        }
        return xml;
    }

    @Override
    public void close() throws IOException {
        // Nothing to close.
    }
}
