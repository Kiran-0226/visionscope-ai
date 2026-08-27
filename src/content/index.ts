import {
  scanImages,
  imageToDataURL,
  type ScannedImage,
} from "./scanner";

console.log(
  "VisionScope AI content script loaded"
);

/*
 * Message sent when the popup wants to scan
 * images on the current webpage.
 */
interface ScanImagesMessage {
  type: "SCAN_IMAGES";
}

/*
 * Message sent when the popup needs the
 * original data of a blob/data image.
 */
interface GetImageDataMessage {
  type: "GET_IMAGE_DATA";
  imageSrc: string;
}

type Message =
  | ScanImagesMessage
  | GetImageDataMessage;

type Response =
  | {
      success: true;
      images: ScannedImage[];
      count: number;
    }
  | {
      success: true;
      dataURL: string;
    }
  | {
      success: false;
      error: string;
    };

/*
 * Listen for messages from the popup.
 */
chrome.runtime.onMessage.addListener(
  (
    message: Message,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (
      response: Response
    ) => void
  ) => {
    /*
     * =====================================================
     * SCAN IMAGES
     * =====================================================
     */
    if (
      message.type ===
      "SCAN_IMAGES"
    ) {
      try {
        const images =
          scanImages();

        console.log(
          `VisionScope AI found ${images.length} images.`
        );

        sendResponse({
          success: true,
          images,
          count:
            images.length,
        });
      } catch (error) {
        console.error(
          "Image scanning failed:",
          error
        );

        sendResponse({
          success: false,
          error:
            error instanceof
            Error
              ? error.message
              : "Unable to scan images.",
        });
      }

      return true;
    }

    /*
     * =====================================================
     * GET ORIGINAL IMAGE DATA
     * =====================================================
     *
     * This is primarily used for blob URLs.
     *
     * scanner.ts fetches the blob directly from the
     * webpage and converts it to a Data URL WITHOUT
     * using canvas.
     *
     * Therefore the original file bytes are preserved.
     */
    if (
      message.type ===
      "GET_IMAGE_DATA"
    ) {
      console.log(
        "Getting original image data:",
        message.imageSrc
      );

      imageToDataURL(
        message.imageSrc
      )
        .then((dataURL) => {
          console.log(
            "Original image data successfully retrieved."
          );

          sendResponse({
            success: true,
            dataURL,
          });
        })
        .catch((error) => {
          console.error(
            "Original image retrieval failed:",
            error
          );

          sendResponse({
            success: false,
            error:
              error instanceof
              Error
                ? error.message
                : "Unable to retrieve original image data.",
          });
        });

      /*
       * Keep the message channel open for
       * the asynchronous operation.
       */
      return true;
    }

    return false;
  }
);