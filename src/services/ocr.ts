import Tesseract from "tesseract.js";

export interface OCRResult {
  text: string;
  confidence: number;
}

export async function extractTextFromImage(
  imageSource: string
): Promise<OCRResult> {
  console.log("Starting local OCR...");

  const worker = await Tesseract.createWorker("eng", 1, {
    workerPath: chrome.runtime.getURL(
      "tesseract/worker.min.js"
    ),

    langPath: chrome.runtime.getURL(
      "tesseract/"
    ),

    corePath: chrome.runtime.getURL(
      "tesseract/tesseract-core.wasm.js"
    ),

    workerBlobURL: false,

    logger: (message) => {
      console.log("Tesseract:", message);
    }
  });

  try {
    const result = await worker.recognize(imageSource);

    return {
      text: result.data.text.trim(),
      confidence: result.data.confidence
    };
  } finally {
    await worker.terminate();
  }
}