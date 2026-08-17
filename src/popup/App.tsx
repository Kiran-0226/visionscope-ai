import { useState } from "react";
import { extractTextFromImage } from "../services/ocr";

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
}

async function imageBlobToPNGDataURL(
  blob: Blob
): Promise<string> {
  console.log(
    "Downloaded image:",
    blob.type,
    blob.size,
    "bytes"
  );

  if (blob.type === "image/svg+xml") {
    throw new Error(
      "SVG images are not supported for OCR yet."
    );
  }

  if (!blob.type.startsWith("image/")) {
    throw new Error(
      `Server returned ${blob.type || "unknown data"}, not an image.`
    );
  }

  let bitmap: ImageBitmap;

  try {
    bitmap = await createImageBitmap(blob);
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
    const canvas = document.createElement("canvas");

    canvas.width = bitmap.width;
    canvas.height = bitmap.height;

    const context = canvas.getContext("2d");

    if (!context) {
      throw new Error(
        "Could not create canvas context."
      );
    }

    context.drawImage(bitmap, 0, 0);

    return canvas.toDataURL("image/png");
  } finally {
    bitmap.close();
  }
}

function App() {
  const [images, setImages] = useState<ScannedImage[]>([]);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");

  const scanPage = async () => {
    setScanning(true);
    setError("");

    try {
      const tabs = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });

      const tab = tabs[0];

      if (!tab?.id) {
        throw new Error("No active tab found.");
      }

      const response = await chrome.tabs.sendMessage(tab.id, {
        type: "SCAN_IMAGES",
      });

      if (!response?.success) {
        throw new Error("Image scan failed.");
      }

      setImages(response.images);
    } catch (error) {
      console.error("VisionScope scan error:", error);

      setError(
        "Unable to scan this page. Refresh the webpage and try again."
      );
    } finally {
      setScanning(false);
    }
  };

  const analyzeImageText = async (
    imageId: number,
    imageSrc: string
  ) => {
    setImages((currentImages) =>
      currentImages.map((image) =>
        image.id === imageId
          ? {
            ...image,
            ocrLoading: true,
            ocrText: undefined,
            ocrConfidence: undefined,
          }
          : image
      )
    );

    try {
      let dataURL: string;

      /*
       * Data URLs can be sent directly to Tesseract.
       */
      if (imageSrc.startsWith("data:")) {
        dataURL = imageSrc;
      }

      /*
       * Blob URLs belong to the webpage.
       * Ask the content script to convert them.
       */
      else if (imageSrc.startsWith("blob:")) {
        const tabs = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });

        const tab = tabs[0];

        if (!tab?.id) {
          throw new Error("No active tab found.");
        }

        console.log("Getting blob image data from webpage...");

        const imageResponse = await chrome.tabs.sendMessage(
          tab.id,
          {
            type: "GET_IMAGE_DATA",
            imageSrc,
          }
        );

        if (!imageResponse?.success) {
          throw new Error(
            imageResponse?.error ||
            "Could not get blob image data."
          );
        }

        dataURL = imageResponse.dataURL;
      }

      /*
       * Normal HTTP/HTTPS images:
       * Fetch them directly from the extension.
       * This avoids the webpage's canvas CORS restrictions.
       */
      else {
        console.log("Fetching image from extension...");

        const response = await fetch(imageSrc, {
          credentials: "include",
        });

        if (!response.ok) {
          throw new Error(
            `Image download failed: HTTP ${response.status}`
          );
        }

        const blob = await response.blob();

        dataURL = await imageBlobToPNGDataURL(blob);

        console.log("Image converted to PNG for OCR.");
      }

      console.log("Image data ready for OCR.");

      const result = await extractTextFromImage(dataURL);

      console.log("OCR result:", result);

      const cleanedText = result.text.trim();

      const hasEnoughText =
        cleanedText.length >= 3;

      const hasReasonableConfidence =
        result.confidence >= 40;

      const validText =
        hasEnoughText && hasReasonableConfidence
          ? cleanedText
          : "";

      setImages((currentImages) =>
        currentImages.map((image) =>
          image.id === imageId
            ? {
              ...image,
              ocrText: validText,
              ocrConfidence: result.confidence,
              ocrLoading: false,
            }
            : image
        )
      );
    } catch (error) {
      console.error("OCR failed:", error);

      setImages((currentImages) =>
        currentImages.map((image) =>
          image.id === imageId
            ? {
              ...image,
              ocrText:
                error instanceof Error
                  ? `OCR failed: ${error.message}`
                  : "OCR failed. Check the console.",
              ocrLoading: false,
            }
            : image
        )
      );
    }
  };

  return (
    <div className="app">
      <header className="header">
        <h1>VisionScope AI</h1>
        <p>See Beyond Pixels.</p>
      </header>

      <main>
        <button
          className="scan-button"
          onClick={scanPage}
          disabled={scanning}
        >
          {scanning ? "Scanning..." : "🔍 Scan Images"}
        </button>

        {error && <div className="error">{error}</div>}

        {images.length > 0 && (
          <div className="results">
            <h2>
              {images.length} image
              {images.length !== 1 ? "s" : ""} found
            </h2>

            {images.map((image) => (
              <div className="image-card" key={image.id}>
                <img
                  src={image.src}
                  alt={image.alt || `Image ${image.id}`}
                />

                <div className="image-info">
                  <strong>Image {image.id}</strong>

                  <p>
                    Display: {image.width} × {image.height}
                  </p>

                  <p>
                    Original: {image.naturalWidth} ×{" "}
                    {image.naturalHeight}
                  </p>

                  <p>
                    Format: {image.format}
                  </p>

                  {image.alt && <p>Alt: {image.alt}</p>}
                  {image.format === "SVG" ? (
                    <button
                      className="ocr-button"
                      disabled
                    >
                      🚫 SVG — OCR unavailable
                    </button>
                  ) : (
                    <button
                      className="ocr-button"
                      onClick={() =>
                        analyzeImageText(image.id, image.src)
                      }
                      disabled={image.ocrLoading}
                    >
                      {image.ocrLoading
                        ? "Reading..."
                        : "📝 Extract Text"}
                    </button>
                  )}
                  {image.ocrText !== undefined && (
                    <div className="ocr-result">
                      <strong>Detected Text</strong>

                      <p>
                        {image.ocrText || "No text detected."}
                      </p>

                      {image.ocrConfidence !== undefined && (
                        <small>
                          Confidence: {image.ocrConfidence.toFixed(1)}%
                        </small>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {!scanning && images.length === 0 && !error && (
          <div className="empty">
            <div className="empty-icon">🖼️</div>

            <h2>No scan yet</h2>

            <p>
              Click the button above to find images on the current webpage.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;