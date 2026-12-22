/**
 * lib_pdf_generator - Shared Backend PDF Engine (OpenHTMLtoPDF 1.1.x + PDFBox 3 + JSoup)
 * Stateless, thread-safe per-call helpers loaded by sequences via include("js/pdf_engine.js").
 */
if (typeof C8O === "undefined") {
	var C8O = {};
}

C8O.pdfGenerator = (function () {
	var File = Packages.java.io.File;
	var ByteArrayOutputStream = Packages.java.io.ByteArrayOutputStream;
	var FileOutputStream = Packages.java.io.FileOutputStream;
	var StandardCharsets = Packages.java.nio.charset.StandardCharsets;
	var Base64 = Packages.java.util.Base64;
	var Integer = Packages.java.lang.Integer;
	var Engine = Packages.com.twinsoft.convertigo.engine.Engine;

	var DEFAULT_PAGE_CONFIG = {
		format: "A4",
		orientation: "portrait",
		marginTopMm: 16,
		marginBottomMm: 15,
		marginLeftMm: 18,
		marginRightMm: 18,
		fontFamily: "Carlito",
		fontSizePt: 9.5,
		lineHeight: 1.38,
		headingColor: "#1A428A",
		showLogo: true,
		logoDataUri: "",
		orgLine1: "",
		orgLine2: "",
		showAgentBox: false,
		repeatHeader: true,
		showPageNumbers: true
	};

	var ALLOWED_CSS_PROPERTIES = {
		"background-color": true,
		"border": true,
		"border-bottom": true,
		"border-bottom-color": true,
		"border-bottom-style": true,
		"border-bottom-width": true,
		"border-collapse": true,
		"border-color": true,
		"border-left": true,
		"border-left-color": true,
		"border-left-style": true,
		"border-left-width": true,
		"border-radius": true,
		"border-right": true,
		"border-right-color": true,
		"border-right-style": true,
		"border-right-width": true,
		"border-spacing": true,
		"border-style": true,
		"border-top": true,
		"border-top-color": true,
		"border-top-style": true,
		"border-top-width": true,
		"border-width": true,
		"break-after": true,
		"break-before": true,
		"break-inside": true,
		"clear": true,
		"color": true,
		"direction": true,
		"display": true,
		"float": true,
		"font-family": true,
		"font-size": true,
		"font-style": true,
		"font-weight": true,
		"height": true,
		"letter-spacing": true,
		"line-height": true,
		"list-style-position": true,
		"list-style-type": true,
		"margin": true,
		"margin-bottom": true,
		"margin-left": true,
		"margin-right": true,
		"margin-top": true,
		"max-height": true,
		"max-width": true,
		"min-height": true,
		"min-width": true,
		"padding": true,
		"padding-bottom": true,
		"padding-left": true,
		"padding-right": true,
		"padding-top": true,
		"page-break-after": true,
		"page-break-before": true,
		"page-break-inside": true,
		"text-align": true,
		"text-decoration": true,
		"text-indent": true,
		"text-transform": true,
		"vertical-align": true,
		"white-space": true,
		"width": true,
		"word-break": true
	};

	var SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/i;
	var SAFE_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
	var TAG_KEY_RE = /\{([a-zA-Z][a-zA-Z0-9_.-]*)\}/g;
	var PILL_TAG_RE = /<span\b[^>]*class="[^"]*\blpg-tag\b[^"]*"[^>]*>[\s\S]*?\{([a-zA-Z][a-zA-Z0-9_.-]*)\}[\s\S]*?<\/span>/gi;
	var MAX_TEMPLATE_CHARS = 512 * 1024;
	var MAX_DATA_CHARS = 256 * 1024;
	var MAX_REPEATED_CHARS = 4 * 1024 * 1024;
	var REPEAT_ATTR = "data-lpg-repeat";
	var REPEAT_BLOCK_RE = /^(p|h[1-6]|div|section|article|blockquote|pre)$/;

	function enforcePayloadLimit(label, val, maxLen) {
		if (val === null || val === undefined) {
			return;
		}
		var len = String(val).length;
		if (len > maxLen) {
			throw new Error("Taille maximale dépassée pour " + label + " (" + len + " > " + maxLen + " caractères).");
		}
	}

	function toStr(val, fallback) {
		if (val === null || val === undefined) {
			return fallback !== undefined ? fallback : "";
		}
		return String(val);
	}

	function toBool(val, fallback) {
		if (val === null || val === undefined || val === "") {
			return fallback;
		}
		if (typeof val === "boolean") {
			return val;
		}
		var s = String(val).trim().toLowerCase();
		if (s === "true" || s === "1" || s === "yes") {
			return true;
		}
		if (s === "false" || s === "0" || s === "no") {
			return false;
		}
		return fallback;
	}

	function clampNum(val, min, max, fallback) {
		var n = Number(val);
		if (isNaN(n) || !isFinite(n)) {
			return fallback;
		}
		if (n < min) {
			return min;
		}
		if (n > max) {
			return max;
		}
		return n;
	}

	function isStringLike(val) {
		if (typeof val === "string") {
			return true;
		}
		if (val && typeof val === "object") {
			if (typeof val.charAt === "function" && typeof val.substring === "function") {
				return true;
			}
			try {
				if (typeof val.getClass === "function") {
					var cn = String(val.getClass().getName());
					if (cn === "java.lang.String" || cn === "java.lang.StringBuilder" || cn === "java.lang.StringBuffer") {
						return true;
					}
				}
			} catch (ignoreCls) {}
		}
		return false;
	}

	function parseJsonSafe(raw, fallback) {
		if (raw === null || raw === undefined) {
			return fallback;
		}
		if (isStringLike(raw)) {
			var s = String(raw).trim();
			if (!s) {
				return fallback;
			}
			try {
				return JSON.parse(s);
			} catch (e) {
				return fallback;
			}
		}
		if (typeof raw === "object") {
			return raw;
		}
		return fallback;
	}

	// Unlike parseJsonSafe, refuses a text that is not a JSON object instead of silently ignoring it
	function parseJsonObject(label, raw, fallback) {
		if (!isStringLike(raw) || !String(raw).trim()) {
			return parseJsonSafe(raw, fallback);
		}
		var parsed;
		try {
			parsed = JSON.parse(String(raw).trim());
		} catch (e) {
			throw new Error(label + " invalide : JSON mal formé (" + (e && e.message ? e.message : e) + ").");
		}
		if (parsed === null) {
			return fallback;
		}
		if (typeof parsed !== "object" || parsed instanceof Array) {
			throw new Error(label + " invalide : objet JSON attendu.");
		}
		return parsed;
	}

	function escapeHtml(text) {
		return toStr(text, "")
			.replace(/&/g, "&amp;")
			.replace(/</g, "&lt;")
			.replace(/>/g, "&gt;")
			.replace(/"/g, "&quot;")
			.replace(/'/g, "&#39;");
	}

	function escapeCssFontName(name) {
		return toStr(name, "Carlito").replace(/[^a-zA-Z0-9 _-]/g, "").trim() || "Carlito";
	}

	function sanitizeFileName(name) {
		var clean = toStr(name, "document.pdf")
			.replace(/[\/\\:*?"<>|\x00-\x1f]/g, "_")
			.replace(/\s+/g, "_")
			.trim();
		if (!clean || clean === "." || clean === "..") {
			clean = "document.pdf";
		}
		if (!/\.pdf$/i.test(clean)) {
			clean += ".pdf";
		}
		return clean;
	}

	function getProjectDir(ctx) {
		try {
			var p = Engine.projectDir("lib_pdf_generator");
			if (p) {
				var f = new File(String(p));
				if (f.exists()) {
					return f;
				}
			}
		} catch (ignore1) {}
		try {
			if (ctx && ctx.project) {
				var dir = ctx.project.getDirPath();
				if (dir) {
					return new File(String(dir));
				}
			}
		} catch (ignore2) {}
		return new File(".");
	}

	function parseFontMeta(fileName) {
		var base = String(fileName).replace(/\.(ttf|otf)$/i, "");
		var style = "NORMAL";
		var weight = 400;
		var familyRaw = base;

		var idx = base.lastIndexOf("-");
		if (idx > 0) {
			familyRaw = base.substring(0, idx);
			var variant = base.substring(idx + 1).toLowerCase();
			if (variant.indexOf("bold") !== -1) {
				weight = 700;
			}
			if (variant.indexOf("italic") !== -1 || variant.indexOf("oblique") !== -1) {
				style = "ITALIC";
			}
		}

		// Friendly CSS family name (e.g., LiberationSans -> Liberation Sans, Carlito -> Carlito)
		var family = familyRaw.replace(/([a-z])([A-Z])/g, "$1 $2").trim();
		return {
			name: family,
			family: family,
			rawFamily: familyRaw,
			weight: weight,
			style: style,
			fileName: String(fileName)
		};
	}

	function listAvailableFonts(ctx) {
		var projDir = getProjectDir(ctx);
		var fontsDir = new File(projDir, "fonts");
		var byFamily = {};
		var order = [];

		if (fontsDir.exists() && fontsDir.isDirectory()) {
			var entries = fontsDir.listFiles();
			if (entries != null) {
				var names = [];
				for (var i = 0; i < entries.length; i++) {
					if (entries[i].isFile() && /\.(ttf|otf)$/i.test(String(entries[i].getName()))) {
						names.push(String(entries[i].getName()));
					}
				}
				names.sort();
				for (var j = 0; j < names.length; j++) {
					var meta = parseFontMeta(names[j]);
					if (!byFamily[meta.family]) {
						byFamily[meta.family] = {
							name: meta.name,
							family: meta.family,
							files: []
						};
						order.push(meta.family);
					}
					byFamily[meta.family].files.push(meta.fileName);
				}
			}
		}

		var fonts = [];
		for (var k = 0; k < order.length; k++) {
			fonts.push(byFamily[order[k]]);
		}
		return { fonts: fonts };
	}

	function parseAllowedTags(allowedTagsJson) {
		var parsed = parseJsonSafe(allowedTagsJson, null);
		if (!parsed || !(parsed instanceof Array)) {
			return null;
		}
		var map = {};
		for (var i = 0; i < parsed.length; i++) {
			var entry = parsed[i];
			if (typeof entry === "string" && entry.trim()) {
				map[entry.trim()] = true;
			} else if (entry && typeof entry === "object" && entry.key) {
				map[String(entry.key).trim()] = true;
			}
		}
		return map;
	}

	function sanitizeCssValue(value) {
		var trimmed = toStr(value, "").trim();
		if (!trimmed) {
			return "";
		}
		for (var i = 0; i < trimmed.length; i++) {
			var code = trimmed.charCodeAt(i);
			if (code < 32 || code === 127) {
				return "";
			}
		}
		if (trimmed.indexOf("\\") !== -1) {
			return "";
		}
		var lower = trimmed.toLowerCase().replace(/\s+/g, "");
		if (
			lower.indexOf("url(") !== -1 ||
			lower.indexOf("expression(") !== -1 ||
			lower.indexOf("javascript:") !== -1 ||
			lower.indexOf("vbscript:") !== -1 ||
			lower.indexOf("@import") !== -1 ||
			lower.indexOf("behavior:") !== -1 ||
			lower.indexOf("-moz-binding") !== -1
		) {
			return "";
		}
		return trimmed;
	}

	function sanitizeStyleAttr(styleStr) {
		var raw = toStr(styleStr, "");
		if (!raw.trim()) {
			return "";
		}
		var parts = raw.split(";");
		var kept = [];
		for (var i = 0; i < parts.length; i++) {
			var decl = parts[i].trim();
			if (!decl) {
				continue;
			}
			var colonIdx = decl.indexOf(":");
			if (colonIdx <= 0) {
				continue;
			}
			var prop = decl.substring(0, colonIdx).trim().toLowerCase();
			if (!ALLOWED_CSS_PROPERTIES[prop]) {
				continue;
			}
			var val = sanitizeCssValue(decl.substring(colonIdx + 1));
			if (val) {
				kept.push(prop + ": " + val);
			}
		}
		return kept.join("; ");
	}

	function isSafeDataImageUri(uri) {
		var s = toStr(uri, "").trim();
		if (!s) {
			return false;
		}
		return SAFE_DATA_IMAGE_RE.test(s);
	}

	function sanitizeInlineSvg(svgXml) {
		var Jsoup = use("org.jsoup.Jsoup");
		var Parser = use("org.jsoup.parser.Parser");
		var doc = Jsoup.parse(String(svgXml), "", Parser.xmlParser());
		var svg = doc.selectFirst("svg");
		if (svg == null) {
			return "";
		}
		// Remove dangerous SVG tags
		svg.select("script, foreignObject, iframe, object, embed, audio, video, animate, set").remove();
		var all = svg.getAllElements();
		for (var i = 0; i < all.size(); i++) {
			var el = all.get(i);
			var attrs = el.attributes().asList();
			var toRemove = [];
			for (var j = 0; j < attrs.size(); j++) {
				var attr = attrs.get(j);
				var key = String(attr.getKey()).toLowerCase();
				var val = String(attr.getValue()).trim();
				if (key.indexOf("on") === 0) {
					toRemove.push(String(attr.getKey()));
				} else if (key === "href" || key === "xlink:href" || key === "src") {
					if (val.indexOf("#") !== 0) {
						toRemove.push(String(attr.getKey()));
					}
				} else if (key === "style") {
					var cleanCss = sanitizeStyleAttr(val);
					if (cleanCss) {
						el.attr("style", cleanCss);
					} else {
						toRemove.push("style");
					}
				}
			}
			for (var r = 0; r < toRemove.length; r++) {
				el.removeAttr(toRemove[r]);
			}
		}
		if (!svg.hasAttr("xmlns")) {
			svg.attr("xmlns", "http://www.w3.org/2000/svg");
		}
		return String(svg.outerHtml());
	}

	function decodeSvgDataUriToInline(dataUri, className, maxHeightPx) {
		var s = toStr(dataUri, "").trim();
		if (!/^data:image\/svg\+xml;base64,/i.test(s)) {
			return "";
		}
		try {
			var b64 = s.replace(/^data:image\/svg\+xml;base64,/i, "").replace(/\s+/g, "");
			var bytes = Base64.getDecoder().decode(b64);
			var rawSvg = new Packages.java.lang.String(bytes, StandardCharsets.UTF_8);
			var cleanSvg = sanitizeInlineSvg(String(rawSvg));
			if (!cleanSvg) {
				return "";
			}
			var cls = className ? ' class="' + escapeHtml(className) + '"' : "";
			var style = maxHeightPx ? ' style="display:inline-block;height:' + maxHeightPx + 'px;line-height:0;"' : "";
			return "<span" + cls + style + ">" + cleanSvg + "</span>";
		} catch (e) {
			return "";
		}
	}

	function xhtmlOutputSettings() {
		var OutputSettings = use("org.jsoup.nodes.Document$OutputSettings");
		var Syntax = use("org.jsoup.nodes.Document$OutputSettings$Syntax");
		var EscapeMode = use("org.jsoup.nodes.Entities$EscapeMode");
		var outSettings = new OutputSettings();
		outSettings.syntax(Syntax.xml);
		outSettings.escapeMode(EscapeMode.xhtml);
		outSettings.charset("UTF-8");
		outSettings.prettyPrint(false);
		return outSettings;
	}

	function sanitizeHtmlFragment(html, convertSvgImages) {
		var raw = toStr(html, "");
		if (!raw.trim()) {
			return "";
		}
		var Jsoup = use("org.jsoup.Jsoup");
		var Safelist = use("org.jsoup.safety.Safelist");

		var safelist = new Safelist();
		safelist.addTags(
			"p", "h1", "h2", "h3", "h4", "h5", "h6",
			"strong", "b", "em", "i", "u", "s", "sub", "sup", "small",
			"blockquote", "pre", "code",
			"ul", "ol", "li", "br", "hr",
			"div", "span", "section", "header", "footer", "article",
			"table", "thead", "tbody", "tfoot", "tr", "td", "th", "colgroup", "col", "caption",
			"img"
		);
		safelist.addAttributes(":all", "class", "style");
		safelist.addAttributes("span", "data-tag", "contenteditable");
		safelist.addAttributes("p", "align");
		safelist.addAttributes("div", "align");
		safelist.addAttributes("h1", "align");
		safelist.addAttributes("h2", "align");
		safelist.addAttributes("h3", "align");
		safelist.addAttributes("h4", "align");
		safelist.addAttributes("table", "border", "cellpadding", "cellspacing", "width", "align");
		safelist.addAttributes("td", "colspan", "rowspan", "width", "height", "align", "valign");
		safelist.addAttributes("th", "colspan", "rowspan", "width", "height", "align", "valign");
		safelist.addAttributes("col", "span", "width");
		safelist.addAttributes("img", "src", "alt", "title", "width", "height");
		safelist.addProtocols("img", "src", "data");

		var outSettings = xhtmlOutputSettings();

		var cleaned = String(Jsoup.clean(raw, "", safelist, outSettings));
		var doc = Jsoup.parseBodyFragment(cleaned);
		doc.outputSettings(outSettings);

		// Post-pass: sanitize inline style attributes and enforce strict data:image/* on <img>
		var elements = doc.body().getAllElements();
		for (var i = 0; i < elements.size(); i++) {
			var el = elements.get(i);
			if (el === doc.body()) {
				continue;
			}
			if (el.hasAttr("style")) {
				var cleanStyle = sanitizeStyleAttr(el.attr("style"));
				if (cleanStyle) {
					el.attr("style", cleanStyle);
				} else {
					el.removeAttr("style");
				}
			}
			var tagName = String(el.tagName()).toLowerCase();
			if (tagName === "img") {
				var src = String(el.attr("src")).trim();
				if (!isSafeDataImageUri(src)) {
					el.remove();
					continue;
				}
				if (convertSvgImages && /^data:image\/svg\+xml;base64,/i.test(src)) {
					var inlineSvg = decodeSvgDataUriToInline(src, String(el.attr("class")), null);
					if (inlineSvg) {
						el.after(inlineSvg);
						el.remove();
					}
				}
			}
		}

		return String(doc.body().html());
	}

	function detectUnclosedBraces(text) {
		// Strip HTML tags first so attribute content does not interfere
		var stripped = toStr(text, "").replace(/<[^>]*>/g, " ");
		var depth = 0;
		for (var i = 0; i < stripped.length; i++) {
			var ch = stripped.charAt(i);
			if (ch === "{") {
				if (depth > 0) {
					return true;
				}
				depth++;
			} else if (ch === "}") {
				if (depth === 0) {
					return true;
				}
				depth--;
			}
		}
		return depth !== 0;
	}

	function validateTemplate(params) {
		var tpl = parseJsonSafe(params.templateJson, {});
		var bodyHtml = params.bodyHtml !== undefined && params.bodyHtml !== null && String(params.bodyHtml) !== ""
			? String(params.bodyHtml)
			: toStr(tpl.bodyHtml, "");
		var headerHtml = params.headerHtml !== undefined && params.headerHtml !== null && String(params.headerHtml) !== ""
			? String(params.headerHtml)
			: toStr(tpl.headerHtml, "");
		var footerHtml = params.footerHtml !== undefined && params.footerHtml !== null && String(params.footerHtml) !== ""
			? String(params.footerHtml)
			: toStr(tpl.footerHtml, "");

		var allowedMap = parseAllowedTags(params.allowedTagsJson);
		var combined = [headerHtml, bodyHtml, footerHtml].join("\n");

		var warnings = [];
		var usedMap = {};
		var usedTags = [];
		var unknownMap = {};
		var unknownTags = [];

		// Normalize pill tags before scanning
		var normalized = combined.replace(PILL_TAG_RE, "{$1}");
		var strippedForTags = normalized.replace(/<[^>]*>/g, " ");
		var match;
		TAG_KEY_RE.lastIndex = 0;
		while ((match = TAG_KEY_RE.exec(strippedForTags)) !== null) {
			var key = match[1];
			if (!usedMap[key]) {
				usedMap[key] = true;
				usedTags.push(key);
			}
			if (allowedMap !== null && !allowedMap[key] && !unknownMap[key]) {
				unknownMap[key] = true;
				unknownTags.push(key);
			}
		}

		var unclosedBraces =
			detectUnclosedBraces(headerHtml) ||
			detectUnclosedBraces(bodyHtml) ||
			detectUnclosedBraces(footerHtml);

		if (unclosedBraces) {
			warnings.push("Accolade non fermée ou mal appariée détectée dans le modèle.");
		}
		if (unknownTags.length > 0) {
			warnings.push("Balises inconnues détectées : " + unknownTags.join(", "));
		}
		if (/<script\b/i.test(combined) || /\bon[a-z]+\s*=/i.test(combined) || /javascript:/i.test(combined)) {
			warnings.push("Contenu HTML potentiellement dangereux (script/handler) détecté ; il sera supprimé lors de la sanitisation.");
		}
		if (/<img\b[^>]*\bsrc\s*=\s*["']?\s*(https?:|file:)/i.test(combined)) {
			warnings.push("Image externe (http/https/file) détectée ; seules les images data:image/* embarquées sont autorisées (protection SSRF).");
		}
		if (!bodyHtml.trim()) {
			warnings.push("Le corps du document (bodyHtml) est vide.");
		}

		var valid = !unclosedBraces && unknownTags.length === 0;
		return {
			valid: valid,
			usedTags: usedTags,
			unknownTags: unknownTags,
			unclosedBraces: unclosedBraces,
			warnings: warnings
		};
	}

	function normalizePageConfig(rawCfg) {
		var cfg = {};
		for (var k in DEFAULT_PAGE_CONFIG) {
			if (DEFAULT_PAGE_CONFIG.hasOwnProperty(k)) {
				cfg[k] = DEFAULT_PAGE_CONFIG[k];
			}
		}
		if (rawCfg && typeof rawCfg === "object") {
			var fmt = toStr(rawCfg.format, cfg.format).toUpperCase();
			cfg.format = fmt === "LETTER" ? "Letter" : "A4";
			var orient = toStr(rawCfg.orientation, cfg.orientation).toLowerCase();
			cfg.orientation = orient === "landscape" ? "landscape" : "portrait";
			cfg.marginTopMm = clampNum(rawCfg.marginTopMm, 5, 60, cfg.marginTopMm);
			cfg.marginBottomMm = clampNum(rawCfg.marginBottomMm, 5, 60, cfg.marginBottomMm);
			cfg.marginLeftMm = clampNum(rawCfg.marginLeftMm, 5, 60, cfg.marginLeftMm);
			cfg.marginRightMm = clampNum(rawCfg.marginRightMm, 5, 60, cfg.marginRightMm);
			cfg.fontFamily = escapeCssFontName(rawCfg.fontFamily || cfg.fontFamily);
			cfg.fontSizePt = clampNum(rawCfg.fontSizePt, 6, 24, cfg.fontSizePt);
			cfg.lineHeight = clampNum(rawCfg.lineHeight, 1.0, 3.0, cfg.lineHeight);
			var col = toStr(rawCfg.headingColor, cfg.headingColor).trim();
			cfg.headingColor = SAFE_COLOR_RE.test(col) ? col : cfg.headingColor;
			cfg.showLogo = toBool(rawCfg.showLogo, cfg.showLogo);
			cfg.logoDataUri = isSafeDataImageUri(rawCfg.logoDataUri) ? String(rawCfg.logoDataUri).trim() : "";
			cfg.orgLine1 = toStr(rawCfg.orgLine1, "");
			cfg.orgLine2 = toStr(rawCfg.orgLine2, "");
			cfg.showAgentBox = toBool(rawCfg.showAgentBox, cfg.showAgentBox);
			cfg.repeatHeader = toBool(rawCfg.repeatHeader, cfg.repeatHeader);
			cfg.showPageNumbers = toBool(rawCfg.showPageNumbers, cfg.showPageNumbers);
		}
		return cfg;
	}

	function hasOwn(obj, key) {
		return Object.prototype.hasOwnProperty.call(obj, key);
	}

	function typeTag(val) {
		return Object.prototype.toString.call(val);
	}

	// "lignes" for {lignes.designation} when dataObj.lignes is an array, else null.
	// An exact "lignes.designation" key of the data wins, as for any other tag.
	function listNameOf(key, dataObj) {
		var dot = key.indexOf(".");
		if (dot < 1 || !dataObj || hasOwn(dataObj, key)) {
			return null;
		}
		var name = key.substring(0, dot);
		return hasOwn(dataObj, name) && typeTag(dataObj[name]) === "[object Array]" ? name : null;
	}

	function listNamesIn(text, dataObj) {
		var names = [];
		if (text.indexOf("{") === -1) {
			return names;
		}
		text.replace(TAG_KEY_RE, function (full, key) {
			var name = listNameOf(key, dataObj);
			if (name !== null && names.indexOf(name) === -1) {
				names.push(name);
			}
			return full;
		});
		return names;
	}

	// The element printed once per item: the closest table row or list item, else the closest block
	function findRepeatTarget(el, body) {
		var block = null;
		for (var cur = el; cur && cur !== body; cur = cur.parent()) {
			var name = String(cur.tagName()).toLowerCase();
			if (name === "tr" || name === "li") {
				return cur;
			}
			if (block === null && REPEAT_BLOCK_RE.test(name)) {
				block = cur;
			}
		}
		return block !== null ? block : (el === body ? null : el);
	}

	function assertSameList(first, second) {
		if (first !== second) {
			throw new Error("Une ligne répétée ne peut utiliser qu'une seule liste : " + first + " et " + second + " sont mélangées.");
		}
	}

	// Cuts the fragment around the elements to repeat: [{ html, list: null }, { html, list: "lignes" }, ...]
	function splitRepeatedElements(html, dataObj) {
		if (listNamesIn(html, dataObj).length === 0) {
			return [{ html: html, list: null }];
		}
		var Jsoup = use("org.jsoup.Jsoup");
		var TextNode = use("org.jsoup.nodes.TextNode");
		var doc = Jsoup.parseBodyFragment(html);
		doc.outputSettings(xhtmlOutputSettings());
		var body = doc.body();

		var elements = body.getAllElements();
		for (var i = 0; i < elements.size(); i++) {
			var texts = elements.get(i).textNodes();
			for (var j = 0; j < texts.size(); j++) {
				var names = listNamesIn(String(texts.get(j).getWholeText()), dataObj);
				var target = names.length > 0 ? findRepeatTarget(elements.get(i), body) : null;
				for (var n = 0; target !== null && n < names.length; n++) {
					assertSameList(target.hasAttr(REPEAT_ATTR) ? String(target.attr(REPEAT_ATTR)) : names[n], names[n]);
					target.attr(REPEAT_ATTR, names[n]);
				}
			}
		}

		// The template cannot hold this marker: it is drawn for this call
		var marker = "lpg-" + String(Packages.java.util.UUID.randomUUID()) + "-lpg";
		var repeated = [];
		var marked = body.getElementsByAttribute(REPEAT_ATTR);
		for (var m = 0; m < marked.size(); m++) {
			var el = marked.get(m);
			var list = String(el.attr(REPEAT_ATTR));
			var outer = null;
			for (var up = el.parent(); up; up = up.parent()) {
				if (up.hasAttr(REPEAT_ATTR)) {
					outer = up;
				}
			}
			if (outer !== null) {
				// Already printed with the element around it, for the same item
				assertSameList(String(outer.attr(REPEAT_ATTR)), list);
			} else {
				repeated.push({ el: el, list: list });
			}
		}
		marked.removeAttr(REPEAT_ATTR);
		for (var r = 0; r < repeated.length; r++) {
			repeated[r].html = String(repeated[r].el.outerHtml());
			repeated[r].el.replaceWith(new TextNode(marker));
		}

		var around = String(body.html()).split(marker);
		var parts = [{ html: around[0], list: null }];
		for (var k = 0; k < repeated.length; k++) {
			parts.push({ html: repeated[k].html, list: repeated[k].list });
			parts.push({ html: around[k + 1], list: null });
		}
		return parts;
	}

	function mergeTagsInFragment(sanitizedHtml, dataObj, mode, allowedMap, missingMap, missingKeys, unknownMap, unknownTags) {
		if (!sanitizedHtml) {
			return "";
		}
		// list and item: the list being repeated and its current item, null outside a repeated element
		function mergeTags(html, list, item) {
			return html.replace(TAG_KEY_RE, function (full, key) {
				var isUnknown = allowedMap !== null && !allowedMap[key];
				if (isUnknown && !unknownMap[key]) {
					unknownMap[key] = true;
					unknownTags.push(key);
				}
				if (mode === "tags") {
					var cls = isUnknown ? "lpg-tag-unknown" : "lpg-tag-preview";
					return '<span class="' + cls + '">{' + escapeHtml(key) + "}</span>";
				}
				var inItem = list !== null && listNameOf(key, dataObj) === list;
				var source = inItem ? item : dataObj;
				var field = inItem ? key.substring(list.length + 1) : key;
				if (source && hasOwn(source, field) && source[field] !== null && source[field] !== undefined) {
					var escaped = escapeHtml(String(source[field]));
					return escaped.replace(/\r?\n/g, "<br />");
				}
				if (!missingMap[key]) {
					missingMap[key] = true;
					missingKeys.push(key);
				}
				return "";
			});
		}

		// Unwrap HugeRTE tag pills first so they merge cleanly
		var prepared = sanitizedHtml.replace(PILL_TAG_RE, "{$1}");
		if (mode === "tags") {
			return mergeTags(prepared, null, null);
		}
		var parts = splitRepeatedElements(prepared, dataObj);
		var merged = [];
		var repeatedChars = 0;
		for (var i = 0; i < parts.length; i++) {
			var list = parts[i].list;
			if (list === null) {
				merged.push(mergeTags(parts[i].html, null, null));
				continue;
			}
			var items = dataObj[list];
			for (var j = 0; j < items.length; j++) {
				if (typeTag(items[j]) !== "[object Object]") {
					throw new Error("Liste " + list + " invalide : objet JSON attendu pour l'élément " + (j + 1) + ".");
				}
				var row = mergeTags(parts[i].html, list, items[j]);
				repeatedChars += row.length;
				if (repeatedChars > MAX_REPEATED_CHARS) {
					throw new Error("Document trop volumineux : les lignes répétées dépassent " + MAX_REPEATED_CHARS + " caractères.");
				}
				merged.push(row);
			}
		}
		return merged.join("");
	}

	function buildDefaultHeaderHtml(cfg, dataObj, mode, convertSvgForPdf) {
		var hasLogo = cfg.showLogo && cfg.logoDataUri;
		var hasOrg = !!(cfg.orgLine1 || cfg.orgLine2);
		if (!hasLogo && !hasOrg && !cfg.showAgentBox) {
			return "";
		}
		var logoMarkup = "";
		if (hasLogo) {
			if (convertSvgForPdf && /^data:image\/svg\+xml;base64,/i.test(cfg.logoDataUri)) {
				logoMarkup = decodeSvgDataUriToInline(cfg.logoDataUri, "lpg-hdr-logo-svg", 34);
			}
			if (!logoMarkup) {
				logoMarkup = '<img class="lpg-hdr-logo" src="' + cfg.logoDataUri + '" alt="Logo" />';
			}
		}

		var orgHtml = "";
		if (cfg.orgLine1) {
			orgHtml += '<div class="lpg-hdr-org1">' + escapeHtml(cfg.orgLine1) + "</div>";
		}
		if (cfg.orgLine2) {
			orgHtml += '<div class="lpg-hdr-org2">' + escapeHtml(cfg.orgLine2) + "</div>";
		}

		var agentHtml = "";
		if (cfg.showAgentBox) {
			var agentName = dataObj && dataObj.civilite_nom ? escapeHtml(dataObj.civilite_nom) : (mode === "tags" ? '<span class="lpg-tag-preview">{civilite_nom}</span>' : "");
			var agentRef = dataObj && dataObj.reference ? escapeHtml(dataObj.reference) : (mode === "tags" ? '<span class="lpg-tag-preview">{reference}</span>' : "");
			if (agentName || agentRef) {
				agentHtml = '<div class="lpg-agent-box">';
				if (agentName) {
					agentHtml += '<div class="lpg-agent-name">' + agentName + "</div>";
				}
				if (agentRef) {
					agentHtml += '<div class="lpg-agent-ref">Réf. ' + agentRef + "</div>";
				}
				agentHtml += "</div>";
			}
		}

		return (
			'<table class="lpg-hdr-table"><tr>' +
			(logoMarkup ? '<td class="lpg-hdr-logo-cell">' + logoMarkup + "</td>" : "") +
			'<td class="lpg-hdr-org-cell">' + orgHtml + "</td>" +
			(agentHtml ? '<td class="lpg-hdr-agent-cell">' + agentHtml + "</td>" : "") +
			"</tr></table>"
		);
	}

	function buildFontStack(fontFamily) {
		var stack = [fontFamily, "Carlito", "Liberation Sans"];
		var seen = {};
		var out = [];
		for (var i = 0; i < stack.length; i++) {
			var f = stack[i];
			if (f && !seen[f]) {
				seen[f] = true;
				out.push("'" + f + "'");
			}
		}
		out.push("sans-serif");
		return out.join(", ");
	}

	function buildXhtmlDocument(headerMerged, bodyMerged, footerMerged, cfg) {
		var hasRunningHeader = !!headerMerged;
		var hasRunningFooter = !!footerMerged || cfg.showPageNumbers;
		var fontStack = buildFontStack(cfg.fontFamily);

		// Reserve top/bottom margin space when running headers/footers exist
		var topMm = cfg.marginTopMm;
		var bottomMm = cfg.marginBottomMm;
		var effectiveTopMm = hasRunningHeader && cfg.repeatHeader ? Math.max(topMm, 26) : topMm;
		var effectiveBottomMm = hasRunningFooter ? Math.max(bottomMm, 18) : bottomMm;

		var pageCss = "";
		pageCss += "@page {\n";
		pageCss += "  size: " + cfg.format + " " + cfg.orientation + ";\n";
		pageCss += "  margin: " + effectiveTopMm + "mm " + cfg.marginRightMm + "mm " + effectiveBottomMm + "mm " + cfg.marginLeftMm + "mm;\n";
		if (hasRunningHeader && cfg.repeatHeader) {
			pageCss += "  @top-center {\n";
			pageCss += "    content: element(lpgRunningHeader);\n";
			pageCss += "    width: 100%;\n";
			pageCss += "    vertical-align: bottom;\n";
			pageCss += "    padding-bottom: 3mm;\n";
			pageCss += "  }\n";
		}
		if (footerMerged) {
			pageCss += "  @bottom-left {\n";
			pageCss += "    content: element(lpgRunningFooter);\n";
			pageCss += "    vertical-align: top;\n";
			pageCss += "    padding-top: 2mm;\n";
			pageCss += "  }\n";
		}
		if (cfg.showPageNumbers) {
			pageCss += "  @bottom-right {\n";
			pageCss += '    content: "Page " counter(page) " / " counter(pages);\n';
			pageCss += "    font-family: " + fontStack + ";\n";
			pageCss += "    font-size: 8pt;\n";
			pageCss += "    color: #5b6770;\n";
			pageCss += "    vertical-align: top;\n";
			pageCss += "    padding-top: 2.5mm;\n";
			pageCss += "  }\n";
		}
		pageCss += "}\n";

		var styles = [
			pageCss,
			"html, body {",
			"  margin: 0; padding: 0;",
			"  font-family: " + fontStack + ";",
			"  font-size: " + cfg.fontSizePt + "pt;",
			"  line-height: " + cfg.lineHeight + ";",
			"  color: #1f2933;",
			"}",
			"h1 { font-size: 14pt; color: " + cfg.headingColor + "; margin: 0 0 8pt 0; padding-bottom: 4pt; border-bottom: 1.5pt solid " + cfg.headingColor + "; page-break-after: avoid; break-after: avoid; }",
			"h2 { font-size: 11pt; color: " + cfg.headingColor + "; margin: 11pt 0 4pt 0; page-break-after: avoid; break-after: avoid; }",
			"h3 { font-size: 10pt; color: " + cfg.headingColor + "; margin: 8pt 0 3pt 0; page-break-after: avoid; break-after: avoid; }",
			"h4 { font-size: 9.5pt; color: " + cfg.headingColor + "; margin: 6pt 0 2pt 0; page-break-after: avoid; break-after: avoid; }",
			"p { margin: 0 0 5.5pt 0; text-align: justify; }",
			"ul, ol { margin: 3pt 0 6pt 16pt; padding: 0; }",
			"li { margin-bottom: 2.5pt; }",
			"table { width: 100%; border-collapse: collapse; margin: 6pt 0; -fs-table-paginate: paginate; }",
			"tr { page-break-inside: avoid; }",
			"tfoot { display: table-row-group; }",
			"th, td { border: 0.5pt solid #cbd5e1; padding: 4pt 6pt; text-align: left; vertical-align: top; }",
			"th { background-color: #f1f5f9; font-weight: bold; color: " + cfg.headingColor + "; }",
			".lpg-running-header { position: running(lpgRunningHeader); width: 100%; border-bottom: 0.75pt solid #cbd5e1; padding-bottom: 3pt; margin-bottom: 4pt; font-size: 8.5pt; color: #334155; }",
			".lpg-first-header { width: 100%; border-bottom: 0.75pt solid #cbd5e1; padding-bottom: 5pt; margin-bottom: 10pt; font-size: 8.5pt; color: #334155; }",
			".lpg-running-footer { position: running(lpgRunningFooter); font-size: 8pt; color: #5b6770; border-top: 0.5pt solid #d8e0e8; padding-top: 2pt; width: 100%; }",
			".lpg-hdr-table { width: 100%; border-collapse: collapse; margin: 0; }",
			".lpg-hdr-table td { border: 0; padding: 0; vertical-align: middle; }",
			".lpg-hdr-logo-cell { width: 42mm; padding-right: 4mm; }",
			".lpg-hdr-logo { max-height: 11mm; max-width: 38mm; }",
			".lpg-hdr-logo-svg svg { max-height: 11mm; max-width: 38mm; }",
			".lpg-hdr-org1 { font-weight: bold; font-size: 9.5pt; color: " + cfg.headingColor + "; }",
			".lpg-hdr-org2 { font-size: 8pt; color: #475569; }",
			".lpg-hdr-agent-cell { text-align: right; width: 52mm; }",
			".lpg-agent-box { border: 0.5pt solid #cbd5e1; background-color: #f8fafc; padding: 3pt 6pt; text-align: left; font-size: 8pt; }",
			".lpg-agent-name { font-weight: bold; color: #0f172a; }",
			".lpg-agent-ref { color: #475569; }",
			".sig-block, .lpg-sig-block { page-break-inside: avoid; break-inside: avoid; margin-top: 12pt; border: 0.5pt solid #cbd5e1; padding: 8pt; background-color: #fcfdff; }",
			".sig-block table, .lpg-sig-block table { margin: 0; }",
			".sig-block td, .lpg-sig-block td { border: 0; width: 50%; padding: 4pt 8pt; vertical-align: top; }",
			".pdf-page-break, .lpg-page-break { page-break-before: always; break-before: page; height: 0; margin: 0; padding: 0; border: 0; }",
			".lpg-tag-preview { background-color: #fef08a; color: #854d0e; padding: 0.5pt 3pt; border-radius: 2pt; font-family: monospace; font-size: 8.5pt; }",
			".lpg-tag-unknown { background-color: #fecaca; color: #991b1b; padding: 0.5pt 3pt; border-radius: 2pt; font-family: monospace; font-size: 8.5pt; font-weight: bold; }"
		].join("\n");

		var headerBlock = "";
		if (hasRunningHeader) {
			if (cfg.repeatHeader) {
				headerBlock = '<div class="lpg-running-header">' + headerMerged + "</div>\n";
			} else {
				headerBlock = '<div class="lpg-first-header">' + headerMerged + "</div>\n";
			}
		}

		var footerBlock = footerMerged
			? '<div class="lpg-running-footer">' + footerMerged + "</div>\n"
			: "";

		return (
			'<?xml version="1.0" encoding="UTF-8"?>\n' +
			'<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd">\n' +
			'<html xmlns="http://www.w3.org/1999/xhtml" lang="fr" xml:lang="fr">\n' +
			"<head>\n" +
			'  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />\n' +
			'  <style type="text/css">\n/*<![CDATA[*/\n' +
			styles +
			"\n/*]]>*/\n  </style>\n" +
			"</head>\n" +
			"<body>\n" +
			headerBlock +
			footerBlock +
			'<div class="lpg-body">\n' +
			bodyMerged +
			"\n</div>\n" +
			"</body>\n" +
			"</html>"
		);
	}

	function renderHtml(params, convertSvgForPdf) {
		enforcePayloadLimit("templateJson", params.templateJson, MAX_TEMPLATE_CHARS);
		enforcePayloadLimit("bodyHtml", params.bodyHtml, MAX_TEMPLATE_CHARS);
		enforcePayloadLimit("headerHtml", params.headerHtml, 128 * 1024);
		enforcePayloadLimit("footerHtml", params.footerHtml, 64 * 1024);
		enforcePayloadLimit("dataJson", params.dataJson, MAX_DATA_CHARS);

		var tpl = parseJsonObject("templateJson", params.templateJson, {});
		var rawBody = params.bodyHtml !== undefined && params.bodyHtml !== null && String(params.bodyHtml) !== ""
			? String(params.bodyHtml)
			: toStr(tpl.bodyHtml, "");
		var rawHeader = params.headerHtml !== undefined && params.headerHtml !== null && String(params.headerHtml) !== ""
			? String(params.headerHtml)
			: toStr(tpl.headerHtml, "");
		var rawFooter = params.footerHtml !== undefined && params.footerHtml !== null && String(params.footerHtml) !== ""
			? String(params.footerHtml)
			: toStr(tpl.footerHtml, "");
		var rawPageCfg = params.pageConfigJson !== undefined && params.pageConfigJson !== null && String(params.pageConfigJson) !== ""
			? parseJsonObject("pageConfigJson", params.pageConfigJson, tpl.pageConfig || {})
			: (tpl.pageConfig || {});

		var cfg = normalizePageConfig(rawPageCfg);
		var dataObj = parseJsonObject("dataJson", params.dataJson, {});
		var mode = toStr(params.mode, "data").trim().toLowerCase() === "tags" ? "tags" : "data";
		var allowedMap = parseAllowedTags(params.allowedTagsJson);

		var cleanBody = sanitizeHtmlFragment(rawBody, !!convertSvgForPdf);
		var cleanHeader = rawHeader.trim()
			? sanitizeHtmlFragment(rawHeader, !!convertSvgForPdf)
			: buildDefaultHeaderHtml(cfg, dataObj, mode, !!convertSvgForPdf);
		var cleanFooter = sanitizeHtmlFragment(rawFooter, !!convertSvgForPdf);

		var missingMap = {};
		var missingKeys = [];
		var unknownMap = {};
		var unknownTags = [];

		var headerMerged = rawHeader.trim()
			? mergeTagsInFragment(cleanHeader, dataObj, mode, allowedMap, missingMap, missingKeys, unknownMap, unknownTags)
			: cleanHeader;
		var bodyMerged = mergeTagsInFragment(cleanBody, dataObj, mode, allowedMap, missingMap, missingKeys, unknownMap, unknownTags);
		var footerMerged = mergeTagsInFragment(cleanFooter, dataObj, mode, allowedMap, missingMap, missingKeys, unknownMap, unknownTags);

		var xhtmlDocument = buildXhtmlDocument(headerMerged, bodyMerged, footerMerged, cfg);

		return {
			status: "ok",
			xhtmlDocument: xhtmlDocument,
			bodyMerged: bodyMerged,
			headerMerged: headerMerged,
			footerMerged: footerMerged,
			missingKeys: missingKeys,
			unknownTags: unknownTags
		};
	}

	function registerEmbeddedFonts(builder, ctx) {
		var FontStyle = use("com.openhtmltopdf.outputdevice.helper.BaseRendererBuilder$FontStyle");
		var projDir = getProjectDir(ctx);
		var fontsDir = new File(projDir, "fonts");
		if (!fontsDir.exists() || !fontsDir.isDirectory()) {
			return;
		}
		var entries = fontsDir.listFiles();
		if (entries == null) {
			return;
		}

		// Metric-compatible aliases so legacy templates naming Calibri/Arial/Times work identically
		var aliasMap = {
			"Carlito": ["Calibri"],
			"Liberation Sans": ["Arial", "Helvetica"],
			"Liberation Serif": ["Times New Roman", "Georgia"]
		};

		for (var i = 0; i < entries.length; i++) {
			var f = entries[i];
			if (!f.isFile() || !/\.(ttf|otf)$/i.test(String(f.getName()))) {
				continue;
			}
			var meta = parseFontMeta(f.getName());
			var fsStyle = meta.style === "ITALIC" ? FontStyle.ITALIC : FontStyle.NORMAL;
			var weightInt = Integer.valueOf(meta.weight);

			builder.useFont(f, meta.family, weightInt, fsStyle, true);
			if (meta.rawFamily && meta.rawFamily !== meta.family) {
				builder.useFont(f, meta.rawFamily, weightInt, fsStyle, true);
			}
			var aliases = aliasMap[meta.family];
			if (aliases) {
				for (var a = 0; a < aliases.length; a++) {
					builder.useFont(f, aliases[a], weightInt, fsStyle, true);
				}
			}
		}
	}

	function resolveSafeOutputFile(outputPath, ctx) {
		var raw = toStr(outputPath, "").trim();
		if (!raw) {
			return null;
		}
		if (raw.indexOf("\0") !== -1 || raw.indexOf("..") !== -1) {
			throw new Error("outputPath invalide (traversal interdit).");
		}
		if (!/\.pdf$/i.test(raw)) {
			throw new Error("outputPath doit se terminer par .pdf.");
		}
		var projDir = getProjectDir(ctx);
		var defaultOutRoot = new File(projDir, "_private/pdf-output");
		var tmpRoot = new File(String(Packages.java.lang.System.getProperty("java.io.tmpdir")));

		var target = new File(raw);
		if (!target.isAbsolute()) {
			target = new File(defaultOutRoot, raw);
		}
		var canonTarget = String(target.getCanonicalPath());
		var canonDefault = String(defaultOutRoot.getCanonicalPath());
		var canonTmp = String(tmpRoot.getCanonicalPath());

		var inDefault = canonTarget.indexOf(canonDefault + File.separator) === 0;
		var inTmp = canonTarget.indexOf(canonTmp + File.separator) === 0;
		if (!inDefault && !inTmp) {
			throw new Error("outputPath hors répertoire autorisé (_private/pdf-output ou tmpdir uniquement).");
		}
		var parent = target.getParentFile();
		if (parent != null && !parent.exists()) {
			parent.mkdirs();
		}
		return target;
	}

	function generatePdf(params, ctx) {
		var fileName = sanitizeFileName(params.fileName);
		var returnBase64 = toBool(params.returnBase64, true);

		try {
			var rendered = renderHtml(params, true);
			var PdfRenderEngine = use("com.convertigo.pdf.PdfRenderEngine");
			var projDir = getProjectDir(ctx);
			var fontsDir = new File(projDir, "fonts");
			var pdfRes = PdfRenderEngine.renderPdf(rendered.xhtmlDocument, String(fontsDir.getAbsolutePath()));

			var pdfBytes = pdfRes.pdfBytes;
			var sizeBytes = pdfBytes.length;
			var pageCount = Number(pdfRes.pageCount);

			var outFile = resolveSafeOutputFile(params.outputPath, ctx);
			if (outFile != null) {
				var fos = new FileOutputStream(outFile);
				try {
					fos.write(pdfBytes);
				} finally {
					fos.close();
				}
			}

			var pdfBase64 = returnBase64 ? String(Base64.getEncoder().encodeToString(pdfBytes)) : "";
			return {
				status: "ok",
				fileName: fileName,
				sizeBytes: sizeBytes,
				pageCount: pageCount,
				pdfBase64: pdfBase64,
				error: ""
			};
		} catch (e) {
			var msg = e && e.message ? String(e.message) : String(e);
			if (typeof log !== "undefined" && log && log.error) {
				log.error("[lib_pdf_generator] generatePdf error: " + msg);
			}
			return {
				status: "error",
				fileName: fileName,
				sizeBytes: 0,
				pageCount: 0,
				pdfBase64: "",
				error: msg
			};
		}
	}

	return {
		listAvailableFonts: listAvailableFonts,
		validateTemplate: validateTemplate,
		renderHtml: renderHtml,
		generatePdf: generatePdf
	};
})();
