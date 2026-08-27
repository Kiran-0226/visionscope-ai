import Tesseract from "tesseract.js";

export interface OCRResult {
  text: string;
  confidence: number;
}

export async function extractTextFromImage(
  imageSource: string
): Promise<OCRResult> {
  console.log(
    "Starting local OCR..."
  );

  /*
   * Tesseract expects a valid image source.
   *
   * Our App.tsx normally provides a PNG Data URL.
   */
  if (
    !imageSource ||
    !imageSource.startsWith("data:image/")
  ) {
    throw new Error(
      "OCR received an invalid image source."
    );
  }

  let worker:
    Awaited<
      ReturnType<
        typeof Tesseract.createWorker
      >
    > | null = null;

  try {
    /*
     * Create the Tesseract worker locally.
     *
     * All Tesseract assets are loaded from
     * the Chrome extension instead of an
     * external server.
     */
    worker =
      await Tesseract.createWorker(
        "eng",
        1,
        {
          workerPath:
            chrome.runtime.getURL(
              "tesseract/worker.min.js"
            ),

          langPath:
            chrome.runtime.getURL(
              "tesseract/"
            ),

          corePath:
            chrome.runtime.getURL(
              "tesseract/tesseract-core.wasm.js"
            ),

          /*
           * Prevent Tesseract from creating
           * a remote Blob URL.
           */
          workerBlobURL: false,

          logger: (message) => {
            console.log(
              "Tesseract:",
              message
            );
          },
        }
      );

    console.log(
      "Tesseract worker initialized."
    );

    /*
     * Perform OCR.
     */
    const result =
      await worker.recognize(
        imageSource
      );

    const text =
      result.data.text.trim();

    const confidence =
      Number.isFinite(
        result.data.confidence
      )
        ? result.data.confidence
        : 0;

    console.log(
      "OCR completed:",
      {
        textLength:
          text.length,
        confidence,
      }
    );

    return {
      text,
      confidence,
    };
  } catch (error) {
    console.error(
      "Tesseract OCR error:",
      error
    );

    throw new Error(
      error instanceof Error
        ? `OCR failed: ${error.message}`
        : "OCR processing failed."
    );
  } finally {
    /*
     * Always terminate the worker.
     *
     * This prevents unnecessary CPU/memory
     * usage when the user scans multiple images.
     */
    if (worker) {
      try {
        await worker.terminate();

        console.log(
          "Tesseract worker terminated."
        );
      } catch (error) {
        console.warn(
          "Could not terminate Tesseract worker:",
          error
        );
      }
    }
  }
}