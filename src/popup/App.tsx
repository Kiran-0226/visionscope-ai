import { useState } from "react";
import { extractTextFromImage } from "../services/ocr";
import { analyzeImageFile } from "../services/imageAnalyzer";

interface ScannedImage {
  id: number;
  src: string;
  alt: string;
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
  format: string;

  // OCR state
  ocrText?: string;
  ocrConfidence?: number;
  ocrLoading?: boolean;

  // Security analysis state
  securityAnalysis?: {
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
  };
}

/*
 * ============================================================
 * Convert image Blob into PNG Data URL
 *
 * This conversion is ONLY used for OCR.
 *
 * Security analysis always receives the original Blob.
 * ============================================================
 */
async function imageBlobToPNGDataURL(
  blob: Blob
): Promise<string> {
  console.log(
    "Preparing image for OCR:",
    blob.type,
    blob.size,
    "bytes"
  );

  if (blob.type === "image/svg+xml") {
    throw new Error(
      "SVG images are not supported for OCR."
    );
  }

  if (!blob.type.startsWith("image/")) {
    throw new Error(
      `Server returned ${
        blob.type || "unknown data"
      }, not an image.`
    );
  }

  let bitmap: ImageBitmap;

  try {
    bitmap =
      await createImageBitmap(blob);
  } catch (error) {
    console.error(
      "Image decoding failed:",
      error
    );

    throw new Error(
      `Could not decode ${blob.type} image.`
    );
  }

  try {
    const canvas =
      document.createElement("canvas");

    canvas.width =
      bitmap.width;

    canvas.height =
      bitmap.height;

    const context =
      canvas.getContext("2d");

    if (!context) {
      throw new Error(
        "Could not create canvas context."
      );
    }

    context.drawImage(
      bitmap,
      0,
      0
    );

    return canvas.toDataURL(
      "image/png"
    );
  } finally {
    bitmap.close();
  }
}

/*
 * ============================================================
 * Convert Data URL to Blob
 * ============================================================
 */
async function dataURLToBlob(
  dataURL: string
): Promise<Blob> {
  const response =
    await fetch(dataURL);

  return response.blob();
}

/*
 * ============================================================
 * MAIN APP
 * ============================================================
 */
function App() {
  const [images, setImages] =
    useState<ScannedImage[]>([]);

  const [scanning, setScanning] =
    useState(false);

  const [error, setError] =
    useState("");

  /*
   * ==========================================================
   * Scan images on current webpage
   * ==========================================================
   */
  const scanPage = async () => {
    setScanning(true);
    setError("");

    try {
      const tabs =
        await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });

      const tab = tabs[0];

      if (!tab?.id) {
        throw new Error(
          "No active tab found."
        );
      }

      const response =
        await chrome.tabs.sendMessage(
          tab.id,
          {
            type: "SCAN_IMAGES",
          }
        );

      if (!response?.success) {
        throw new Error(
          "Image scan failed."
        );
      }

      setImages(
        response.images
      );
    } catch (error) {
      console.error(
        "VisionScope scan error:",
        error
      );

      setError(
        "Unable to scan this page. Refresh the webpage and try again."
      );
    } finally {
      setScanning(false);
    }
  };

  /*
   * ==========================================================
   * Analyze one image
   *
   * FLOW:
   *
   * Original Image
   *       ↓
   *      OCR
   *       ↓
   * OCR text + Original Image
   *       ↓
   * QR detection
   *       ↓
   * URL analysis
   *       ↓
   * Security Analysis
   *       ↓
   * Risk Score
   * ==========================================================
   */
  const analyzeImage = async (
    imageId: number,
    imageSrc: string,
    imageFormat: string
  ) => {
    /*
     * Reset previous results.
     */
    setImages(
      (currentImages) =>
        currentImages.map(
          (image) =>
            image.id === imageId
              ? {
                  ...image,
                  ocrLoading: true,
                  ocrText:
                    undefined,
                  ocrConfidence:
                    undefined,
                  securityAnalysis:
                    undefined,
                }
              : image
        )
    );

    try {
      /*
       * ======================================================
       * STEP 1 — GET ORIGINAL IMAGE
       * ======================================================
       */
      let originalBlob: Blob;

      /*
       * DATA URL
       */
      if (
        imageSrc.startsWith("data:")
      ) {
        console.log(
          "Using data URL image..."
        );

        originalBlob =
          await dataURLToBlob(
            imageSrc
          );
      }

      /*
       * BLOB URL
       */
      else if (
        imageSrc.startsWith("blob:")
      ) {
        const tabs =
          await chrome.tabs.query({
            active: true,
            currentWindow: true,
          });

        const tab = tabs[0];

        if (!tab?.id) {
          throw new Error(
            "No active tab found."
          );
        }

        console.log(
          "Getting original blob image data from webpage..."
        );

        const imageResponse =
          await chrome.tabs.sendMessage(
            tab.id,
            {
              type: "GET_IMAGE_DATA",
              imageSrc,
            }
          );

        if (
          !imageResponse?.success
        ) {
          throw new Error(
            imageResponse?.error ||
              "Could not get blob image data."
          );
        }

        originalBlob =
          await dataURLToBlob(
            imageResponse.dataURL
          );
      }

      /*
       * HTTP / HTTPS
       */
      else {
        console.log(
          "Fetching original image from extension..."
        );

        const response =
          await fetch(
            imageSrc,
            {
              credentials:
                "include",
            }
          );

        if (!response.ok) {
          throw new Error(
            `Image download failed: HTTP ${response.status}`
          );
        }

        /*
         * Keep original format.
         */
        originalBlob =
          await response.blob();
      }

      console.log(
        "Original image:",
        originalBlob.type,
        originalBlob.size,
        "bytes"
      );

      /*
       * ======================================================
       * STEP 2 — OCR
       * ======================================================
       */
      let validText = "";

      let ocrConfidence:
        | number
        | undefined;

      /*
       * SVG is analyzed structurally.
       */
      if (
        imageFormat === "SVG"
      ) {
        console.log(
          "SVG detected. Skipping OCR."
        );
      } else {
        console.log(
          "Preparing image for OCR..."
        );

        /*
         * PNG copy ONLY for OCR.
         */
        const dataURL =
          await imageBlobToPNGDataURL(
            originalBlob
          );

        console.log(
          "OCR copy converted to PNG."
        );

        console.log(
          "Starting OCR..."
        );

        const result =
          await extractTextFromImage(
            dataURL
          );

        console.log(
          "OCR result:",
          result
        );

        const cleanedText =
          result.text.trim();

        const hasEnoughText =
          cleanedText.length >= 3;

        const hasReasonableConfidence =
          result.confidence >= 40;

        validText =
          hasEnoughText &&
          hasReasonableConfidence
            ? cleanedText
            : "";

        ocrConfidence =
          result.confidence;

        console.log(
          "Valid OCR text:",
          validText
        );

        console.log(
          "OCR confidence:",
          ocrConfidence
        );
      }

      /*
       * ======================================================
       * STEP 3 — SECURITY ANALYSIS
       * ======================================================
       *
       * Sends:
       *
       * 1. ORIGINAL image Blob
       * 2. OCR text
       *
       * The analyzer performs:
       *
       * - File signature validation
       * - Format analysis
       * - Structure analysis
       * - OCR security analysis
       * - QR detection
       * - URL analysis
       * - Risk scoring
       */
      console.log(
        "Starting image security analysis..."
      );

      const securityAnalysis =
        await analyzeImageFile(
          originalBlob,
          validText
        );

      console.log(
        "Security analysis:",
        securityAnalysis
      );

      /*
       * ======================================================
       * STEP 4 — SAVE RESULTS
       * ======================================================
       */
      setImages(
        (currentImages) =>
          currentImages.map(
            (image) =>
              image.id === imageId
                ? {
                    ...image,

                    ocrText:
                      validText,

                    ocrConfidence,

                    securityAnalysis,

                    ocrLoading:
                      false,
                  }
                : image
          )
      );
    } catch (error) {
      console.error(
        "Image analysis failed:",
        error
      );

      setImages(
        (currentImages) =>
          currentImages.map(
            (image) =>
              image.id === imageId
                ? {
                    ...image,

                    ocrText:
                      error instanceof
                      Error
                        ? `Analysis failed: ${error.message}`
                        : "Analysis failed. Check the console.",

                    ocrLoading:
                      false,
                  }
                : image
          )
      );
    }
  };

  /*
   * ==========================================================
   * UI
   * ==========================================================
   */
  return (
    <div className="app">

      {/* =====================================================
          HEADER
          ===================================================== */}
      <header className="header">

        <h1>
          VisionScope AI
        </h1>

        <p>
          See Beyond Pixels.
        </p>

      </header>

      <main>

        {/* ===================================================
            SCAN BUTTON
            =================================================== */}
        <button
          className="scan-button"
          onClick={scanPage}
          disabled={scanning}
        >
          {scanning
            ? "Scanning..."
            : "🔍 Scan Images"}
        </button>

        {/* ===================================================
            ERROR
            =================================================== */}
        {error && (
          <div className="error">
            {error}
          </div>
        )}

        {/* ===================================================
            RESULTS
            =================================================== */}
        {images.length > 0 && (
          <div className="results">

            <h2>
              {images.length} image
              {images.length !== 1
                ? "s"
                : ""}{" "}
              found
            </h2>

            {images.map(
              (image) => (
                <div
                  className="image-card"
                  key={image.id}
                >

                  {/* IMAGE */}
                  <img
                    src={image.src}
                    alt={
                      image.alt ||
                      `Image ${image.id}`
                    }
                  />

                  <div className="image-info">

                    <strong>
                      Image{" "}
                      {image.id}
                    </strong>

                    <p>
                      Display:{" "}
                      {image.width} ×{" "}
                      {image.height}
                    </p>

                    <p>
                      Original:{" "}
                      {
                        image.naturalWidth
                      } ×{" "}
                      {
                        image.naturalHeight
                      }
                    </p>

                    <p>
                      Format:{" "}
                      {image.format}
                    </p>

                    {image.alt && (
                      <p>
                        Alt:{" "}
                        {image.alt}
                      </p>
                    )}

                    {/* =================================================
                        ANALYZE BUTTON
                        ================================================= */}
                    <button
                      className="ocr-button"
                      onClick={() =>
                        analyzeImage(
                          image.id,
                          image.src,
                          image.format
                        )
                      }
                      disabled={
                        image.ocrLoading
                      }
                    >
                      {image.ocrLoading
                        ? "Analyzing..."
                        : "🔍 Analyze Image"}
                    </button>

                    {/* =================================================
                        OCR RESULT
                        ================================================= */}
                    {image.format !==
                      "SVG" &&
                      image.ocrText !==
                        undefined && (
                        <div className="ocr-result">

                          <strong>
                            📝 Detected Text
                          </strong>

                          <p>
                            {image.ocrText ||
                              "No text detected."}
                          </p>

                          {image.ocrConfidence !==
                            undefined && (
                            <small>
                              Confidence:{" "}
                              {image.ocrConfidence.toFixed(
                                1
                              )}
                              %
                            </small>
                          )}

                        </div>
                      )}

                    {/* =================================================
                        SVG OCR
                        ================================================= */}
                    {image.format ===
                      "SVG" &&
                      image.securityAnalysis && (
                        <div className="ocr-result">

                          <strong>
                            📝 OCR
                          </strong>

                          <p>
                            SVG text extraction
                            is not enabled.
                          </p>

                        </div>
                      )}

                    {/* =================================================
                        SECURITY ANALYSIS
                        ================================================= */}
                    {image.securityAnalysis && (
                      <div className="security-result">

                        <strong>
                          🔐 Security Analysis
                        </strong>

                        <p>
                          Format:{" "}
                          {
                            image
                              .securityAnalysis
                              .format
                          }
                        </p>

                        <p>
                          File Size:{" "}
                          {(
                            image
                              .securityAnalysis
                              .fileSize /
                            1024
                          ).toFixed(
                            1
                          )}{" "}
                          KB
                        </p>

                        <p>
                          Signature:{" "}
                          {image
                            .securityAnalysis
                            .signatureValid
                            ? "✅ Valid"
                            : "⚠️ Invalid"}
                        </p>

                        <p>
                          Risk Score:{" "}
                          {
                            image
                              .securityAnalysis
                              .riskScore
                          }
                          /100
                        </p>

                        <p>
                          Risk Level:{" "}
                          {image
                            .securityAnalysis
                            .riskLevel ===
                          "LOW"
                            ? "🟢 LOW"
                            : image
                                .securityAnalysis
                                .riskLevel ===
                              "MEDIUM"
                            ? "🟡 MEDIUM"
                            : "🔴 HIGH"}
                        </p>

                        {/* =================================================
                            QR CODE ANALYSIS
                            ================================================= */}
                        <div className="qr-result">

                          <strong>
                            📱 QR Code Analysis
                          </strong>

                          <p>
                            QR Code:{" "}
                            {image
                              .securityAnalysis
                              .qrDetected
                              ? "✅ Detected"
                              : "Not detected"}
                          </p>

                          {image
                            .securityAnalysis
                            .qrDetected &&
                            image
                              .securityAnalysis
                              .qrData && (
                              <p>
                                QR Data:{" "}
                                {
                                  image
                                    .securityAnalysis
                                    .qrData
                                }
                              </p>
                            )}

                        </div>

                        {/* =================================================
                            URL ANALYSIS
                            ================================================= */}
                        {image
                          .securityAnalysis
                          .detectedUrls
                          .length > 0 && (
                          <div className="url-result">

                            <strong>
                              🔗 Detected URLs
                            </strong>

                            <ul>
                              {image.securityAnalysis.detectedUrls.map(
                                (
                                  url,
                                  index
                                ) => (
                                  <li
                                    key={
                                      `${url}-${index}`
                                    }
                                  >
                                    {url}
                                  </li>
                                )
                              )}
                            </ul>

                          </div>
                        )}

                        {/* =================================================
                            WARNINGS
                            ================================================= */}
                        {image
                          .securityAnalysis
                          .warnings
                          .length > 0 && (
                          <div>

                            <strong>
                              ⚠️ Security Indicators
                            </strong>

                            <ul>
                              {image.securityAnalysis.warnings.map(
                                (
                                  warning,
                                  index
                                ) => (
                                  <li
                                    key={
                                      index
                                    }
                                  >
                                    {
                                      warning
                                    }
                                  </li>
                                )
                              )}
                            </ul>

                          </div>
                        )}

                      </div>
                    )}

                  </div>
                </div>
              )
            )}

          </div>
        )}

        {/* ===================================================
            EMPTY STATE
            =================================================== */}
        {!scanning &&
          images.length === 0 &&
          !error && (
            <div className="empty">

              <div className="empty-icon">
                🖼️
              </div>

              <h2>
                No scan yet
              </h2>

              <p>
                Click the button above
                to find images on the
                current webpage.
              </p>

            </div>
          )}

      </main>
    </div>
  );
}

export default App;