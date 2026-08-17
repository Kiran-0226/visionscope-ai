import {
  scanImages,
  imageToDataURL,
  type ScannedImage,
} from "./scanner";

console.log("VisionScope AI content script loaded");

interface ScanImagesMessage {
  type: "SCAN_IMAGES";
}

interface GetImageDataMessage {
  type: "GET_IMAGE_DATA";
  imageSrc: string;
}

type Message =
  | ScanImagesMessage
  | GetImageDataMessage;

chrome.runtime.onMessage.addListener(
  (
    message: Message,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response: unknown) => void
  ) => {
    if (message.type === "SCAN_IMAGES") {
      const images: ScannedImage[] = scanImages();

      sendResponse({
        success: true,
        images,
        count: images.length,
      });

      return true;
    }

    if (message.type === "GET_IMAGE_DATA") {
      imageToDataURL(message.imageSrc)
        .then((dataURL) => {
          sendResponse({
            success: true,
            dataURL,
          });
        })
        .catch((error) => {
          console.error("Image conversion failed:", error);

          sendResponse({
            success: false,
            error:
              error instanceof Error
                ? error.message
                : "Unknown image conversion error",
          });
        });

      return true;
    }

    return false;
  }
);