import jsQR from "jsqr";

export interface ImageSecurityAnalysis {
  format: string;
  signatureValid: boolean;
  fileSize: number;
  warnings: string[];
  riskScore: number;
  riskLevel: "LOW" | "MEDIUM" | "HIGH";

  // QR / URL analysis
  qrDetected: boolean;
  qrData?: string;
  detectedUrls: string[];
}

/* =========================================================
   IMAGE FORMAT DETECTION
   ========================================================= */

function getFormatFromBytes(bytes: Uint8Array): string {
  // JPEG
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "JPEG";
  }

  // PNG
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "PNG";
  }

  // GIF
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "GIF";
  }

  // WebP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "WEBP";
  }

  // SVG
  if (looksLikeSVG(bytes)) {
    return "SVG";
  }

  return "UNKNOWN";
}

/* =========================================================
   SVG DETECTION
   ========================================================= */

function looksLikeSVG(bytes: Uint8Array): boolean {
  const text = new TextDecoder()
    .decode(bytes.slice(0, Math.min(bytes.length, 4096)))
    .trim()
    .toLowerCase();

  return (
    text.includes("<svg") ||
    (text.includes("<?xml") && text.includes("<svg"))
  );
}

/* =========================================================
   JPEG ANALYSIS
   ========================================================= */

function analyzeJPEG(bytes: Uint8Array, warnings: string[]): void {
  let endOfImage = -1;

  for (let i = bytes.length - 2; i >= 0; i--) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) {
      endOfImage = i;
      break;
    }
  }

  if (endOfImage === -1) {
    warnings.push("JPEG end-of-image marker was not found.");
    return;
  }

  const trailingBytes = bytes.length - (endOfImage + 2);

  if (trailingBytes > 0) {
    warnings.push(
      `JPEG contains ${trailingBytes} trailing bytes after the image end marker.`
    );
  }

  const text = decodeBinaryText(bytes);

  if (containsSuspiciousText(text)) {
    warnings.push(
      "JPEG contains suspicious script or executable-related text."
    );
  }

  if (/<html[\s>]|<script[\s>]|javascript\s*:/i.test(text)) {
    warnings.push("JPEG contains embedded HTML or script-like content.");
  }
}

/* =========================================================
   PNG ANALYSIS
   ========================================================= */

function analyzePNG(bytes: Uint8Array, warnings: string[]): void {
  const signatureLength = 8;

  if (bytes.length <= signatureLength) {
    warnings.push("PNG file is too small to contain image data.");
    return;
  }

  let offset = signatureLength;
  let foundIHDR = false;
  let foundIDAT = false;
  let foundIEND = false;

  while (offset + 12 <= bytes.length) {
    const length = readUint32BE(bytes, offset);

    const type = readASCII(bytes, offset + 4, 4);
    const chunkEnd = offset + 12 + length;

    if (chunkEnd > bytes.length) {
      warnings.push(
        `PNG chunk ${type || "UNKNOWN"} extends beyond the file boundary.`
      );
      return;
    }

    if (type === "IHDR") {
      foundIHDR = true;
    }

    if (type === "IDAT") {
      foundIDAT = true;
    }

    if (
      type &&
      !isCriticalPNGChunk(type) &&
      !isKnownPNGChunk(type)
    ) {
      warnings.push(`Unknown PNG chunk detected: ${type}.`);
    }

    // PNG metadata text analysis
    if (type === "tEXt" || type === "zTXt" || type === "iTXt") {
      const chunkText = readASCII(bytes, offset + 8, length);

      if (containsSuspiciousText(chunkText)) {
        warnings.push(`PNG ${type} chunk contains suspicious text.`);
      }
    }

    if (type === "IEND") {
      foundIEND = true;

      const trailingBytes = bytes.length - chunkEnd;

      if (trailingBytes > 0) {
        warnings.push(
          `PNG contains ${trailingBytes} bytes after the IEND chunk.`
        );
      }

      break;
    }

    offset = chunkEnd;
  }

  if (!foundIHDR) {
    warnings.push("PNG IHDR chunk was not found.");
  }

  if (!foundIDAT) {
    warnings.push("PNG image data chunk was not found.");
  }

  if (!foundIEND) {
    warnings.push("PNG IEND chunk was not found.");
  }

  const text = decodeBinaryText(bytes);

  if (/<script[\s>]|javascript\s*:|<iframe[\s>]/i.test(text)) {
    warnings.push("PNG contains script-like or HTML-related text.");
  }
}

/* =========================================================
   GIF ANALYSIS
   ========================================================= */

function analyzeGIF(bytes: Uint8Array, warnings: string[]): void {
  if (bytes.length < 13) {
    warnings.push("GIF file is too small to contain a valid header.");
    return;
  }

  if (bytes[bytes.length - 1] !== 0x3b) {
    warnings.push("GIF trailer marker was not found at the end of the file.");
  }

  const text = decodeBinaryText(bytes);

  if (containsSuspiciousText(text)) {
    warnings.push(
      "GIF contains suspicious script or executable-related text."
    );
  }
}

/* =========================================================
   WEBP ANALYSIS
   ========================================================= */

function analyzeWEBP(bytes: Uint8Array, warnings: string[]): void {
  if (bytes.length < 12) {
    warnings.push("WebP file is too small.");
    return;
  }

  const declaredSize = readUint32LE(bytes, 4);
  const expectedFileSize = declaredSize + 8;

  if (expectedFileSize > bytes.length) {
    warnings.push("WebP RIFF size is larger than the actual file.");
  }

  if (expectedFileSize < bytes.length) {
    warnings.push(
      `WebP contains ${
        bytes.length - expectedFileSize
      } bytes beyond the declared RIFF size.`
    );
  }

  const text = decodeBinaryText(bytes);

  if (containsSuspiciousText(text)) {
    warnings.push(
      "WebP contains suspicious script or executable-related text."
    );
  }
}

/* =========================================================
   SVG SECURITY ANALYSIS
   ========================================================= */

function analyzeSVG(bytes: Uint8Array, warnings: string[]): void {
  let svgText = "";

  try {
    svgText = new TextDecoder().decode(bytes);
  } catch {
    warnings.push("SVG content could not be decoded as text.");
    return;
  }

  const normalized = svgText.toLowerCase();

  // 1. Script
  if (/<script[\s>]/i.test(svgText)) {
    warnings.push("SVG contains a script element.");
  }

  // 2. JavaScript URL
  if (/javascript\s*:/i.test(svgText)) {
    warnings.push("SVG contains a JavaScript URL.");
  }

  // 3. Inline event handler
  const eventHandlerPattern = /\bon[a-z]+\s*=/i;

  if (eventHandlerPattern.test(svgText)) {
    warnings.push("SVG contains an inline event handler.");
  }

  // 4. External HTTP resources
  if (
    /(?:href|xlink:href)\s*=\s*["'][^"']*(?:https?:\/\/|\/\/)/i.test(
      svgText
    )
  ) {
    warnings.push("SVG contains an external resource reference.");
  }

  // 5. External CSS
  if (/url\s*\(\s*["']?(?:https?:)?\/\//i.test(svgText)) {
    warnings.push("SVG contains an external CSS/resource URL.");
  }

  // 6. foreignObject
  if (/<foreignObject[\s>]/i.test(svgText)) {
    warnings.push("SVG contains a foreignObject element.");
  }

  // 7. iframe
  if (/<iframe[\s>]/i.test(svgText)) {
    warnings.push("SVG contains an iframe element.");
  }

  // 8. object/embed
  if (/<(object|embed)[\s>]/i.test(svgText)) {
    warnings.push("SVG contains an embedded object or plugin element.");
  }

  // 9. Data resources
  if (
    /data:(?:text\/html|application\/javascript|image\/svg\+xml)/i.test(
      svgText
    )
  ) {
    warnings.push("SVG contains an embedded data resource.");
  }

  // 10. XML entities
  if (/<\!doctype[\s\S]*?(?:<!entity|entity\s+)/i.test(svgText)) {
    warnings.push("SVG contains an XML entity declaration.");
  }

  // 11. Base64
  if (/base64\s*,/i.test(svgText)) {
    warnings.push("SVG contains a Base64-encoded data payload.");
  }

  // 12. Large SVG
  if (bytes.length > 10 * 1024 * 1024) {
    warnings.push("SVG document is unusually large.");
  }

  // 13. Root validation
  if (!normalized.includes("<svg")) {
    warnings.push("SVG root element was not found.");
  }

  // 14. Script-like content
  if (/<html[\s>]|<script[\s>]|<iframe[\s>]/i.test(svgText)) {
    const alreadyReported = warnings.some((warning) =>
      warning.includes("script element")
    );

    if (!alreadyReported) {
      warnings.push("SVG contains HTML or script-like content.");
    }
  }
}

/* =========================================================
   OCR SECURITY ANALYSIS
   ========================================================= */

function analyzeOCRText(
  ocrText: string,
  warnings: string[]
): string[] {
  const text = ocrText.trim().toLowerCase();
  const detectedUrls = extractUrls(ocrText);

  if (!text) {
    return detectedUrls;
  }

  // Suspicious URLs
  if (detectedUrls.length > 0) {
    warnings.push("OCR detected a URL inside the image.");

    for (const url of detectedUrls) {
      analyzeURL(url, warnings, "OCR");
    }
  }

  // Login / credential harvesting language
  const credentialPattern =
    /\b(verify your account|confirm your account|login now|sign in now|enter your password|enter password|verify password|account suspended|account locked)\b/i;

  if (credentialPattern.test(text)) {
    warnings.push(
      "OCR detected text commonly associated with credential or account-verification requests."
    );
  }

  // Urgency / social engineering language
  const urgencyPattern =
    /\b(urgent|immediately|act now|limited time|expires today|final warning|your account will be|click here)\b/i;

  if (urgencyPattern.test(text)) {
    warnings.push("OCR detected urgent or action-oriented language.");
  }

  // Financial/payment language
  const financialPattern =
    /\b(credit card|debit card|bank account|banking details|payment details|cvv|otp|one time password|upi pin|card number)\b/i;

  if (financialPattern.test(text)) {
    warnings.push(
      "OCR detected financial or authentication-related information requests."
    );
  }

  // Executable/script-related terms
  if (containsSuspiciousText(text)) {
    warnings.push("OCR detected script or executable-related text.");
  }

  return detectedUrls;
}

/* =========================================================
   URL EXTRACTION
   ========================================================= */

function extractUrls(text: string): string[] {
  const matches =
    text.match(/(?:https?:\/\/|www\.)[^\s<>"')]+/gi) || [];

  return Array.from(
    new Set(
      matches.map((url) =>
        url.replace(/[.,!?;:]+$/, "")
      )
    )
  );
}

/* =========================================================
   URL SECURITY ANALYSIS
   ========================================================= */

function analyzeURL(
  url: string,
  warnings: string[],
  source: "OCR" | "QR"
): void {
  const originalURL = url.trim();

  if (!originalURL) {
    return;
  }

  // Dangerous URL schemes
  if (/^(javascript|data|vbscript|file):/i.test(originalURL)) {
    warnings.push(
      `${source} detected a potentially dangerous URL scheme.`
    );
    return;
  }

  // Parse URL
  let parsed: URL;

  try {
    const normalizedURL = /^www\./i.test(originalURL)
      ? `https://${originalURL}`
      : originalURL;

    parsed = new URL(normalizedURL);
  } catch {
    warnings.push(
      `${source} detected a malformed or unusual URL.`
    );
    return;
  }

  const hostname = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();
  const query = parsed.search.toLowerCase();
  const fullPath = `${hostname}${pathname}${query}`;

  // Unsupported / unusual protocols
  const allowedProtocols = ["http:", "https:"];

  if (!allowedProtocols.includes(parsed.protocol)) {
    warnings.push(
      `${source} detected an unusual URL protocol.`
    );
    return;
  }

  // HTTP
  if (parsed.protocol === "http:") {
    warnings.push(
      `${source} detected a non-encrypted HTTP URL.`
    );
  }

  // Direct IP address
  const isIPv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname);
  const isIPv6 = hostname.includes(":");

  if (isIPv4 || isIPv6) {
    warnings.push(
      `${source} detected a URL pointing directly to an IP address.`
    );
  }

  // Punycode / internationalized domain
  if (hostname.includes("xn--")) {
    warnings.push(
      `${source} detected a punycode domain that may require additional inspection.`
    );
  }

  // URL shorteners
  const shortenerDomains = new Set([
    "bit.ly",
    "tinyurl.com",
    "t.co",
    "goo.gl",
    "is.gd",
    "ow.ly",
    "buff.ly",
    "rb.gy",
    "cutt.ly",
    "shorturl.at",
    "tiny.cc",
    "rebrand.ly",
  ]);

  if (shortenerDomains.has(hostname)) {
    warnings.push(
      `${source} detected a URL shortener, which hides the final destination.`
    );
  }

  // Userinfo / credential trick
  if (parsed.username || parsed.password) {
    warnings.push(
      `${source} detected embedded credentials in the URL, which may be used to disguise the destination.`
    );
  }

  // Excessive subdomains
  const hostnameParts = hostname
    .split(".")
    .filter(Boolean);

  if (hostnameParts.length >= 5) {
    warnings.push(
      `${source} detected an unusually deep subdomain structure.`
    );
  }

  // Credential / authentication keywords
  const credentialKeywords = [
    "password",
    "passwd",
    "passcode",
    "credential",
    "otp",
    "pin",
    "cvv",
    "security-code",
  ];

  const authenticationKeywords = [
    "login",
    "signin",
    "sign-in",
    "verify",
    "verification",
    "authenticate",
    "confirm",
  ];

  const financialKeywords = [
    "payment",
    "billing",
    "wallet",
    "bank",
    "banking",
    "credit-card",
    "debit-card",
    "card-number",
    "upi",
  ];

  const hasCredentialKeyword = credentialKeywords.some(
    (keyword) => fullPath.includes(keyword)
  );

  const hasAuthenticationKeyword = authenticationKeywords.some(
    (keyword) => fullPath.includes(keyword)
  );

  const hasFinancialKeyword = financialKeywords.some(
    (keyword) => fullPath.includes(keyword)
  );

  if (hasCredentialKeyword) {
    warnings.push(
      `${source} URL contains credential or authentication-sensitive keywords.`
    );
  }

  if (hasFinancialKeyword) {
    warnings.push(
      `${source} URL contains payment or financial-related keywords.`
    );
  }

  if (
    hasAuthenticationKeyword &&
    !hasCredentialKeyword &&
    !hasFinancialKeyword
  ) {
    warnings.push(
      `${source} URL contains an authentication-related path that may require additional inspection.`
    );
  }

  // Sensitive query parameters
  const sensitiveParameters = [
    "password=",
    "passwd=",
    "pass=",
    "token=",
    "auth=",
    "apikey=",
    "api_key=",
    "secret=",
    "otp=",
    "cvv=",
  ];

  if (
    sensitiveParameters.some((parameter) =>
      query.includes(parameter)
    )
  ) {
    warnings.push(
      `${source} URL contains a parameter that may expose sensitive information.`
    );
  }

  // Redirect parameters
  const redirectParameters = [
    "redirect=",
    "redirect_url=",
    "redirect_uri=",
    "return=",
    "return_url=",
    "next=",
    "continue=",
    "url=",
  ];

  if (
    redirectParameters.some((parameter) =>
      query.includes(parameter)
    )
  ) {
    warnings.push(
      `${source} URL contains a redirect parameter that may hide the final destination.`
    );
  }

  // Excessive URL length
  if (originalURL.length > 500) {
    warnings.push(
      `${source} detected an unusually long URL.`
    );
  }

  // Encoded / obfuscated content
  const encodedCharacters =
    (originalURL.match(/%[0-9a-f]{2}/gi) || []).length;

  if (encodedCharacters >= 8) {
    warnings.push(
      `${source} detected heavily encoded URL content that may require additional inspection.`
    );
  }
}

/* =========================================================
   QR CODE DETECTION
   ========================================================= */

/**
 * Decode a QR code locally using jsQR.
 *
 * jsQR runs entirely locally inside the extension.
 * No image or QR content is sent to an external service.
 */
async function detectQRCode(
  blob: Blob
): Promise<string | undefined> {
  let bitmap: ImageBitmap | undefined;

  try {
    bitmap = await createImageBitmap(blob);

    const maxDimension = 2000;

    let width = bitmap.width;
    let height = bitmap.height;

    // Resize very large images to control memory/CPU usage.
    if (width > maxDimension || height > maxDimension) {
      const scale =
        maxDimension / Math.max(width, height);

      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const context = canvas.getContext("2d", {
      willReadFrequently: true,
    });

    if (!context) {
      console.warn(
        "QR detection failed: canvas context unavailable."
      );
      return undefined;
    }

    context.drawImage(
      bitmap,
      0,
      0,
      width,
      height
    );

    const imageData = context.getImageData(
      0,
      0,
      width,
      height
    );

    // Try normal and inverted QR codes.
    const result = jsQR(
      imageData.data,
      imageData.width,
      imageData.height,
      {
        inversionAttempts: "attemptBoth",
      }
    );

    if (result?.data?.trim()) {
      return result.data.trim();
    }

    return undefined;
  } catch (error) {
    console.warn("QR detection failed:", error);
    return undefined;
  } finally {
    bitmap?.close();
  }
}

/* =========================================================
   QR SECURITY ANALYSIS
   ========================================================= */

function analyzeQRData(
  qrData: string,
  warnings: string[]
): string[] {
  const detectedUrls = extractUrls(qrData);

  // Direct URL inside QR
  if (detectedUrls.length > 0) {
    for (const url of detectedUrls) {
      analyzeURL(url, warnings, "QR");
    }

    return detectedUrls;
  }

  // QR can also contain plain text.
  const normalized = qrData.toLowerCase();

  if (
    /\b(verify|login|sign in|password|account|payment|bank|otp|urgent)\b/i.test(
      normalized
    )
  ) {
    warnings.push(
      "QR code contains account, authentication, payment, or urgent-action related text."
    );
  }

  return [];
}

/* =========================================================
   BINARY TEXT ANALYSIS
   ========================================================= */

function decodeBinaryText(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", {
      fatal: false,
    }).decode(bytes);
  } catch {
    return "";
  }
}

function containsSuspiciousText(text: string): boolean {
  return (
    /<script[\s>]/i.test(text) ||
    /javascript\s*:/i.test(text) ||
    /<iframe[\s>]/i.test(text) ||
    /powershell/i.test(text) ||
    /cmd\.exe/i.test(text) ||
    /wscript/i.test(text) ||
    /mshta/i.test(text)
  );
}

/* =========================================================
   INTEGER HELPERS
   ========================================================= */

function readUint32BE(
  bytes: Uint8Array,
  offset: number
): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

function readUint32LE(
  bytes: Uint8Array,
  offset: number
): number {
  return (
    bytes[offset] +
    (bytes[offset + 1] << 8) +
    (bytes[offset + 2] << 16) +
    (bytes[offset + 3] << 24)
  ) >>> 0;
}

function readASCII(
  bytes: Uint8Array,
  offset: number,
  length: number
): string {
  let result = "";

  for (
    let i = 0;
    i < length && offset + i < bytes.length;
    i++
  ) {
    const value = bytes[offset + i];

    if (value >= 32 && value <= 126) {
      result += String.fromCharCode(value);
    }
  }

  return result;
}

/* =========================================================
   PNG HELPERS
   ========================================================= */

function isCriticalPNGChunk(type: string): boolean {
  if (type.length !== 4) {
    return false;
  }

  return type[0] === type[0].toUpperCase();
}

function isKnownPNGChunk(type: string): boolean {
  const knownChunks = new Set([
    "IHDR",
    "PLTE",
    "IDAT",
    "IEND",
    "tRNS",
    "cHRM",
    "gAMA",
    "iCCP",
    "sBIT",
    "sRGB",
    "tEXt",
    "zTXt",
    "iTXt",
    "bKGD",
    "hIST",
    "pHYs",
    "sPLT",
    "tIME",
  ]);

  return knownChunks.has(type);
}

/* =========================================================
   RISK SCORING
   ========================================================= */

/**
 * Calculate a deterministic risk score from structural,
 * OCR, URL and QR findings.
 *
 * QR presence itself is informational and adds 0 points.
 * The content of the QR code is what gets analyzed.
 */
function calculateRisk(
  format: string,
  signatureValid: boolean,
  fileSize: number,
  warnings: string[],
  qrDetected: boolean
): number {
  let score = 0;

  // File integrity
  if (!signatureValid) {
    score += 50;
  }

  if (format === "UNKNOWN") {
    score += 30;
  }

  if (fileSize === 0) {
    score += 40;
  }

  // QR presence is NOT inherently dangerous.
  if (qrDetected) {
    console.log(
      "QR detected. QR presence alone does not increase risk."
    );
  }

  for (const warning of warnings) {
    const lower = warning.toLowerCase();

    // -------------------------------------------------------
    // CRITICAL ACTIVE CONTENT
    // -------------------------------------------------------
    if (
      lower.includes("dangerous url scheme") ||
      lower.includes("javascript") ||
      lower.includes("script element") ||
      lower.includes("inline event handler") ||
      lower.includes("iframe") ||
      lower.includes("embedded object") ||
      lower.includes("executable-related") ||
      lower.includes("script or executable")
    ) {
      score += 35;
      continue;
    }

    // -------------------------------------------------------
    // CREDENTIAL / FINANCIAL DATA
    // -------------------------------------------------------
    if (
      lower.includes("credential") ||
      lower.includes("password") ||
      lower.includes("passcode") ||
      lower.includes("authentication-sensitive") ||
      lower.includes("sensitive information") ||
      lower.includes("financial-related") ||
      lower.includes("payment or financial")
    ) {
      score += 25;
      continue;
    }

    // -------------------------------------------------------
    // EMBEDDED CREDENTIALS
    // -------------------------------------------------------
    if (lower.includes("embedded credentials")) {
      score += 25;
      continue;
    }

    // -------------------------------------------------------
    // URL SHORTENER
    // -------------------------------------------------------
    if (lower.includes("url shortener")) {
      score += 20;
      continue;
    }

    // -------------------------------------------------------
    // IP ADDRESS
    // -------------------------------------------------------
    if (
      lower.includes(
        "pointing directly to an ip address"
      )
    ) {
      score += 20;
      continue;
    }

    // -------------------------------------------------------
    // PUNYCODE
    // -------------------------------------------------------
    if (lower.includes("punycode domain")) {
      score += 20;
      continue;
    }

    // -------------------------------------------------------
    // MALFORMED URL
    // -------------------------------------------------------
    if (lower.includes("malformed or unusual url")) {
      score += 20;
      continue;
    }

    // -------------------------------------------------------
    // UNUSUAL PROTOCOL
    // -------------------------------------------------------
    if (lower.includes("unusual url protocol")) {
      score += 30;
      continue;
    }

    // -------------------------------------------------------
    // REDIRECT
    // -------------------------------------------------------
    if (lower.includes("redirect parameter")) {
      score += 15;
      continue;
    }

    // -------------------------------------------------------
    // HEAVILY ENCODED
    // -------------------------------------------------------
    if (lower.includes("heavily encoded")) {
      score += 15;
      continue;
    }

    // -------------------------------------------------------
    // DEEP SUBDOMAIN
    // -------------------------------------------------------
    if (lower.includes("deep subdomain")) {
      score += 10;
      continue;
    }

    // -------------------------------------------------------
    // AUTHENTICATION PATH
    // -------------------------------------------------------
    // Login/verify paths can be legitimate, so keep this weak.
    if (lower.includes("authentication-related path")) {
      score += 5;
      continue;
    }

    // -------------------------------------------------------
    // HTTP
    // -------------------------------------------------------
    if (lower.includes("non-encrypted http")) {
      score += 8;
      continue;
    }

    // -------------------------------------------------------
    // URGENCY / SOCIAL ENGINEERING
    // -------------------------------------------------------
    if (lower.includes("urgent or action-oriented")) {
      score += 15;
      continue;
    }

    // -------------------------------------------------------
    // QR URL / QR DETECTION
    // -------------------------------------------------------
    // Informational only: zero points.
    // QR presence and a normal QR URL are NOT security findings.
    if (
      lower.includes("qr code contains a url") ||
      lower.includes("qr code detected inside")
    ) {
      continue;
    }

    // -------------------------------------------------------
    // STRUCTURAL INDICATORS
    // -------------------------------------------------------
    if (
      lower.includes("external resource") ||
      lower.includes("external css") ||
      lower.includes("foreignobject") ||
      lower.includes("base64") ||
      lower.includes("xml entity") ||
      lower.includes("embedded data")
    ) {
      score += 15;
      continue;
    }

    // -------------------------------------------------------
    // FILE STRUCTURAL ANOMALIES
    // -------------------------------------------------------
    if (
      lower.includes("trailing bytes") ||
      lower.includes("unknown png chunk") ||
      lower.includes("file boundary") ||
      lower.includes("marker was not found") ||
      lower.includes("riff size") ||
      lower.includes("image data chunk") ||
      lower.includes("root element") ||
      lower.includes("ihdr chunk") ||
      lower.includes("iend chunk")
    ) {
      score += 10;
      continue;
    }

    // -------------------------------------------------------
    // LARGE FILE
    // -------------------------------------------------------
    if (lower.includes("unusually large image")) {
      score += 10;
      continue;
    }

    // -------------------------------------------------------
    // UNKNOWN / UNSUPPORTED
    // -------------------------------------------------------
    if (lower.includes("unknown or unsupported")) {
      score += 30;
      continue;
    }

    // Small contribution for any other warning.
    score += 5;
  }

  return Math.min(Math.max(score, 0), 100);
}

/* =========================================================
   MAIN ANALYZER
   ========================================================= */

export async function analyzeImageFile(
  blob: Blob,
  ocrText: string = ""
): Promise<ImageSecurityAnalysis> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  const format = getFormatFromBytes(bytes);
  const signatureValid = format !== "UNKNOWN";
  const warnings: string[] = [];

  // Basic validation
  if (!signatureValid) {
    warnings.push(
      "Unknown or unsupported image file signature."
    );
  }

  // File size
  if (fileSizeIsSuspicious(bytes.length)) {
    warnings.push(
      "Unusually large image file detected."
    );
  }

  // Format-specific analysis
  switch (format) {
    case "JPEG":
      analyzeJPEG(bytes, warnings);
      break;

    case "PNG":
      analyzePNG(bytes, warnings);
      break;

    case "GIF":
      analyzeGIF(bytes, warnings);
      break;

    case "WEBP":
      analyzeWEBP(bytes, warnings);
      break;

    case "SVG":
      analyzeSVG(bytes, warnings);
      break;

    default:
      break;
  }

  // OCR security analysis
  const detectedUrls = ocrText.trim()
    ? analyzeOCRText(ocrText, warnings)
    : [];

  // QR analysis
  let qrDetected = false;
  let qrData: string | undefined;

  // SVG is intentionally skipped for QR detection.
  // SVG security is handled structurally above.
  if (format !== "SVG") {
    const detectedQR = await detectQRCode(blob);

    if (detectedQR) {
      qrDetected = true;
      qrData = detectedQR;

      const qrUrls = analyzeQRData(
        detectedQR,
        warnings
      );

      // Merge OCR URLs and QR URLs.
      detectedUrls.push(...qrUrls);
    }
  }

  const uniqueUrls = Array.from(
    new Set(detectedUrls)
  );

  // Final risk score
  const riskScore = calculateRisk(
    format,
    signatureValid,
    bytes.length,
    warnings,
    qrDetected
  );

  let riskLevel: "LOW" | "MEDIUM" | "HIGH";

  if (riskScore >= 70) {
    riskLevel = "HIGH";
  } else if (riskScore >= 30) {
    riskLevel = "MEDIUM";
  } else {
    riskLevel = "LOW";
  }

  return {
    format,
    signatureValid,
    fileSize: bytes.length,
    warnings,
    riskScore,
    riskLevel,
    qrDetected,
    qrData,
    detectedUrls: uniqueUrls,
  };
}

/* =========================================================
   FILE SIZE CHECK
   ========================================================= */

function fileSizeIsSuspicious(size: number): boolean {
  return size > 50 * 1024 * 1024;
}
